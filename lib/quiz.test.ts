import { describe, expect, it } from "vitest";
import {
  answerVariants,
  checkShortAnswer,
  makeChoices,
  pickWords,
  shuffle,
  splitMeanings,
  type ChoiceSource,
} from "./quiz";
import { isMonday, mostRecentMonday, weekLabel, weekLabelWithDate } from "./week";
import { parseRows } from "./excel";

// 결정적인 난수(테스트 재현성)
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function words(n: number): ChoiceSource[] {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    meaning_raw: `뜻${i + 1}, 의미${i + 1}`,
    meanings: [`뜻${i + 1}`, `의미${i + 1}`],
  }));
}

describe("splitMeanings", () => {
  it("쉼표와 세미콜론으로 나눈다", () => {
    expect(splitMeanings("하위의, 종속된; 부하")).toEqual(["하위의", "종속된", "부하"]);
  });
  it("괄호 안의 구분자는 나누지 않는다", () => {
    expect(splitMeanings("환기하다; (의견을) 표명하다")).toEqual(["환기하다", "(의견을) 표명하다"]);
    expect(splitMeanings("가다 (오다, 가다), 떠나다")).toEqual(["가다 (오다, 가다)", "떠나다"]);
  });
  it("뜻 안의 공백은 유지하고 연속 공백은 하나로 줄인다", () => {
    expect(splitMeanings("구슬리다,  달래어  ~하게 하다")).toEqual(["구슬리다", "달래어 ~하게 하다"]);
  });
  it("빈 항목과 중복을 제거한다", () => {
    expect(splitMeanings("a,, b, a,")).toEqual(["a", "b"]);
  });
});

describe("checkShortAnswer", () => {
  const meanings = ["훈계하다", "꾸짖다"];
  it("여러 뜻 중 하나만 맞아도 정답", () => {
    expect(checkShortAnswer("훈계하다", meanings)).toBe(true);
    expect(checkShortAnswer("꾸짖다", meanings)).toBe(true);
  });
  it("앞뒤 공백과 연속 공백은 허용", () => {
    expect(checkShortAnswer("  꾸짖다 ", meanings)).toBe(true);
    expect(checkShortAnswer("달래어  ~하게 하다", ["달래어 ~하게 하다"])).toBe(true);
  });
  it("부분 일치와 빈 입력은 오답", () => {
    expect(checkShortAnswer("훈계", meanings)).toBe(false);
    expect(checkShortAnswer("훈계하다, 꾸짖다", meanings)).toBe(false);
    expect(checkShortAnswer("", meanings)).toBe(false);
    expect(checkShortAnswer("   ", meanings)).toBe(false);
  });
  it("유니코드 정규화(NFD로 입력된 한글)를 같은 글자로 본다", () => {
    expect(checkShortAnswer("꾸짖다".normalize("NFD"), meanings)).toBe(true);
  });
});

describe("makeChoices", () => {
  const pool = words(50);
  it("보기 4개, 정답 포함, 중복 없음", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const c = makeChoices(pool[0], pool, seeded(seed));
      expect(c).toHaveLength(4);
      expect(c).toContain(pool[0].meaning_raw);
      expect(new Set(c).size).toBe(4);
    }
  });
  it("정답과 뜻이 겹치는 단어의 보기는 오답으로 쓰지 않는다", () => {
    const correct: ChoiceSource = { id: 1, meaning_raw: "약화시키다, 줄이다", meanings: ["약화시키다", "줄이다"] };
    const overlap: ChoiceSource = { id: 2, meaning_raw: "줄이다, 감소하다", meanings: ["줄이다", "감소하다"] };
    const others = words(10).map((w) => ({ ...w, id: w.id + 10 }));
    for (let seed = 1; seed <= 50; seed++) {
      const c = makeChoices(correct, [correct, overlap, ...others], seeded(seed));
      expect(c).not.toContain(overlap.meaning_raw);
    }
  });
  it("후보가 모자라면 겹침 조건을 완화해서라도 4개를 채운다", () => {
    const correct: ChoiceSource = { id: 1, meaning_raw: "가, 나", meanings: ["가", "나"] };
    const small: ChoiceSource[] = [
      correct,
      { id: 2, meaning_raw: "나, 다", meanings: ["나", "다"] },
      { id: 3, meaning_raw: "가, 라", meanings: ["가", "라"] },
      { id: 4, meaning_raw: "마", meanings: ["마"] },
    ];
    const c = makeChoices(correct, small, seeded(1));
    expect(c).toHaveLength(4);
    expect(new Set(c).size).toBe(4);
  });
  it("정답이 항상 같은 위치에 오지 않는다", () => {
    const positions = new Set<number>();
    for (let seed = 1; seed <= 100; seed++) {
      positions.add(makeChoices(pool[0], pool, seeded(seed)).indexOf(pool[0].meaning_raw));
    }
    expect(positions.size).toBe(4);
  });
});

describe("pickWords / shuffle", () => {
  it("중복 없이 n개를 뽑고 원본을 바꾸지 않는다", () => {
    const src = Array.from({ length: 100 }, (_, i) => i);
    const copy = src.slice();
    const picked = pickWords(src, 40, seeded(7));
    expect(picked).toHaveLength(40);
    expect(new Set(picked).size).toBe(40);
    expect(src).toEqual(copy);
  });
  it("후보가 n보다 적으면 있는 만큼만", () => {
    expect(pickWords([1, 2, 3], 40)).toHaveLength(3);
  });
  it("shuffle은 같은 원소를 유지한다", () => {
    expect(shuffle([1, 2, 3, 4, 5], seeded(3)).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("weekLabel", () => {
  it("월요일이 속한 달과 ceil(일자/7)주", () => {
    expect(weekLabel("2026-12-07")).toBe("12월 1주");
    expect(weekLabel("2026-11-30")).toBe("11월 5주"); // 월말 월요일
    expect(weekLabel("2026-12-14")).toBe("12월 2주");
    expect(weekLabel("2026-11-02")).toBe("11월 1주");
    expect(weekLabelWithDate("2026-11-23")).toBe("11월 4주 (11/23~)");
  });
  it("월요일 판별과 잘못된 날짜", () => {
    expect(isMonday("2026-11-23")).toBe(true);
    expect(isMonday("2026-11-24")).toBe(false);
    expect(isMonday("2026-02-30")).toBe(false);
    expect(isMonday("nonsense")).toBe(false);
  });
  it("mostRecentMonday는 오늘 이전의 가장 가까운 월요일", () => {
    expect(mostRecentMonday(new Date(2026, 10, 28))).toBe("2026-11-23"); // 토요일
    expect(mostRecentMonday(new Date(2026, 10, 23))).toBe("2026-11-23"); // 월요일 당일
    expect(mostRecentMonday(new Date(2026, 10, 29))).toBe("2026-11-23"); // 일요일
  });
});

describe("parseRows (엑셀 → 단어 행)", () => {
  it("제목 행을 건너뛰고 번호/단어/뜻을 읽는다", () => {
    const r = parseRows([
      ["번호", "단어", "뜻"],
      [410, "admonish", "훈계하다, 꾸짖다"],
      [411, " radiant ", "빛나는, 환한"],
      [412, "retrospect", "회상, 회고"],
      [413, "figurative", "비유적인"],
    ]);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { no: 410, word: "admonish", meaning: "훈계하다, 꾸짖다" },
      { no: 411, word: "radiant", meaning: "빛나는, 환한" },
      { no: 412, word: "retrospect", meaning: "회상, 회고" },
      { no: 413, word: "figurative", meaning: "비유적인" },
    ]);
  });
  it("제목 행이 없어도 동작한다", () => {
    const r = parseRows([
      [1, "a", "가"],
      [2, "b", "나"],
      [3, "c", "다"],
      [4, "d", "라"],
    ]);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(4);
  });
  it("빈 행은 건너뛰고, 단어나 뜻이 빠진 행은 오류로 알린다", () => {
    const r = parseRows([
      ["번호", "단어", "뜻"],
      [1, "a", "가"],
      [null, null, null],
      [2, "b", ""],
      [3, "", "다"],
      [4, "d", "라"],
    ]);
    expect(r.errors).toEqual(["4행: 뜻이 비어 있습니다.", "5행: 단어가 비어 있습니다."]);
  });
  it("번호가 숫자가 아니면 순번으로 대체하고 경고", () => {
    const r = parseRows([
      ["x", "a", "가"],
      [2, "b", "나"],
      [3, "c", "다"],
      [4, "d", "라"],
      [5, "e", "마"],
    ]);
    // 첫 행은 제목 행으로 간주되어 건너뜀
    expect(r.rows).toHaveLength(4);
    const r2 = parseRows([
      [1, "a", "가"],
      ["", "b", "나"],
      [3, "c", "다"],
      [4, "d", "라"],
    ]);
    expect(r2.rows[1].no).toBe(2);
    expect(r2.warnings.length).toBe(1);
  });
  it("중복 단어는 경고, 단어 수 부족은 오류", () => {
    const r = parseRows([
      [1, "a", "가"],
      [2, "A", "나"],
    ]);
    expect(r.warnings.length).toBe(1);
    expect(r.errors[0]).toMatch(/최소 4개/);
  });
  it("숫자 셀(엑셀이 숫자로 저장한 단어 등)도 문자열로 변환한다", () => {
    const r = parseRows([
      [1, "a", 1],
      [2, "b", "나"],
      [3, "c", "다"],
      [4, "d", "라"],
    ]);
    expect(r.rows[0].meaning).toBe("1");
  });
});

describe("괄호가 있는 뜻 (주관식)", () => {
  it("answerVariants: 원문과, 괄호와 그 안의 내용을 뺀 형태를 만든다", () => {
    expect(answerVariants("(의견을) 표명하다")).toEqual(["(의견을) 표명하다", "표명하다"]);
    expect(answerVariants("신중한 (조심스러운)")).toEqual(["신중한 (조심스러운)", "신중한"]);
    expect(answerVariants("가다 (오다) 떠나다")).toEqual(["가다 (오다) 떠나다", "가다 떠나다"]);
    expect(answerVariants("환기하다")).toEqual(["환기하다"]); // 괄호가 없으면 원문뿐
  });

  it("answerVariants: 전각 괄호, 중첩 괄호, 여러 괄호를 처리한다", () => {
    expect(answerVariants("（의견을） 표명하다")).toEqual(["（의견을） 표명하다", "표명하다"]);
    expect(answerVariants("신중한 (조심스러운 (매우))")).toEqual(["신중한 (조심스러운 (매우))", "신중한"]);
    expect(answerVariants("(가) 나 (다) 라")).toEqual(["(가) 나 (다) 라", "나 라"]);
  });

  it("answerVariants: 괄호를 빼면 아무것도 남지 않는 뜻은 원문만 허용한다(빈 답은 정답이 아니다)", () => {
    expect(answerVariants("(참고)")).toEqual(["(참고)"]);
    expect(answerVariants("(가) (나)")).toEqual(["(가) (나)"]);
  });

  it("answerVariants: 짝이 맞지 않는 괄호는 그대로 둔다", () => {
    expect(answerVariants("가다 (오다")).toEqual(["가다 (오다"]);
  });

  it("괄호 부분을 뺀 답도 정답, 괄호까지 쓴 원문도 정답", () => {
    const meanings = splitMeanings("환기하다; (의견을) 표명하다");
    expect(meanings).toEqual(["환기하다", "(의견을) 표명하다"]);
    expect(checkShortAnswer("표명하다", meanings)).toBe(true);
    expect(checkShortAnswer("(의견을) 표명하다", meanings)).toBe(true);
    expect(checkShortAnswer("환기하다", meanings)).toBe(true); // 여러 뜻 중 하나만 맞아도 정답
    expect(checkShortAnswer("  표명하다 ", meanings)).toBe(true); // 공백 정규화
  });

  it("뜻 뒤에 괄호가 붙은 경우(신중한 (조심스러운))도 괄호 앞부분만으로 정답", () => {
    const meanings = splitMeanings("신중한 (조심스러운), 현명한");
    expect(meanings).toEqual(["신중한 (조심스러운)", "현명한"]);
    expect(checkShortAnswer("신중한", meanings)).toBe(true);
    expect(checkShortAnswer("현명한", meanings)).toBe(true);
  });

  it("부분 일치, 괄호 안의 내용만 쓴 답, 빈 입력은 여전히 오답", () => {
    const meanings = splitMeanings("환기하다; (의견을) 표명하다");
    expect(checkShortAnswer("표명", meanings)).toBe(false); // 부분 일치
    expect(checkShortAnswer("의견을", meanings)).toBe(false); // 괄호 안 내용만
    expect(checkShortAnswer("의견을 표명하다", meanings)).toBe(false); // 괄호 기호만 뺀 형태는 인정하지 않는다
    expect(checkShortAnswer("", meanings)).toBe(false);
    expect(checkShortAnswer("   ", meanings)).toBe(false);
    // 전부 괄호인 뜻은 빈 입력으로 맞힐 수 없다
    expect(checkShortAnswer("", ["(참고)"])).toBe(false);
  });
});
