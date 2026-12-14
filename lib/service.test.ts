// 서비스 계층 통합 테스트: 기본은 메모리 PGlite로 실제 SQL을 돌린다.
//
// TEST_DATABASE_URL을 주면 그 Postgres(예: Supabase)로 돌린다. 이때는 반드시 전용 스키마(quiz_test)를
// 가리켜야 하고, 아니면 실제 데이터를 건드리지 않도록 테스트를 즉시 중단한다.
//   TEST_DATABASE_URL='postgres://...?options=-c%20search_path%3Dquiz_test' npm test
import { beforeAll, describe, expect, it } from "vitest";
import type * as Service from "./service";

let svc: typeof Service;
let weekId: number;

const rows = Array.from({ length: 400 }, (_, i) => ({
  no: 410 + i,
  word: `word${i + 1}`,
  meaning: `뜻${i + 1}-가, 뜻${i + 1}-나; 뜻${i + 1}-다`,
}));

beforeAll(async () => {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (testUrl) {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: testUrl, max: 1 });
    const [{ s }] = (await pool.query("SELECT current_schema() AS s")).rows;
    const [{ n }] = (
      await pool.query(
        `SELECT count(*)::int AS n FROM information_schema.tables
          WHERE table_schema = current_schema()
            AND table_name IN ('weeks', 'words', 'quiz_runs', 'quiz_run_items')`,
      )
    ).rows;
    await pool.end();
    // 실제 데이터 보호: 전용 스키마(quiz_test)이거나, 앱 테이블이 아직 없는 새 DB일 때만 실행한다.
    if (s !== "quiz_test" && n > 0) {
      throw new Error(
        `TEST_DATABASE_URL이 quiz_test 스키마가 아니고(${s}) 이미 앱 테이블이 있습니다. 실제 데이터 보호를 위해 중단합니다.`,
      );
    }
    process.env.DATABASE_URL = testUrl;
  } else {
    delete process.env.DATABASE_URL;
    process.env.PGLITE_DIR = "memory://";
  }
  svc = await import("./service");
  const res = await svc.importWeek("2026-12-07", rows);
  weekId = res.weekId;
});

/** 한 회차를 끝까지 풀고, 출제된 단어 목록과 결과 화면 데이터를 돌려준다. */
async function playRun(mode: "mcq" | "short", answerCorrectly: (word: string, choices: string[] | null) => string) {
  const runId = await svc.startQuiz(weekId, mode);
  const asked: string[] = [];
  for (;;) {
    const view = await svc.getRunView(runId);
    if (!view?.question) break;
    asked.push(view.question.word);
    const answer = answerCorrectly(view.question.word, view.question.choices);
    await svc.submitAnswer(runId, view.question.itemId, answer);
  }
  return { runId, asked };
}

const correctMeaning = (word: string) => {
  const n = word.replace("word", "");
  return `뜻${n}-가, 뜻${n}-나; 뜻${n}-다`;
};

describe("importWeek", () => {
  it("400개를 저장하고 같은 주차의 재등록은 거부한다", async () => {
    const weeks = await svc.listWeeks();
    expect(weeks).toHaveLength(1);
    expect(weeks[0]).toMatchObject({
      startDate: "2026-12-07",
      total: 400,
      used: { mcq: 0, short: 0 },
      cycle: { mcq: 1, short: 1 },
    });
    await expect(svc.importWeek("2026-12-07", rows)).rejects.toBeInstanceOf(svc.WeekExistsError);
  });
});

describe("객관식 퀴즈 한 회차", () => {
  it("40문제, 보기 4개(정답 포함), 정답/오답 판정, 결과 화면", async () => {
    const runId = await svc.startQuiz(weekId, "mcq");
    const view = await svc.getRunView(runId);
    expect(view).toMatchObject({ total: 40, answered: 0, finished: false });
    expect(view!.question!.choices).toHaveLength(4);
    // 화면용 데이터에 정답(뜻) 필드가 따로 노출되지 않는다
    expect(JSON.stringify(view)).not.toContain("meaning_raw");

    // 같은 모드로 다시 시작하면 같은 run을 이어서 푼다
    expect(await svc.startQuiz(weekId, "mcq")).toBe(runId);

    let correct = 0;
    for (let n = 0; ; n++) {
      const v = await svc.getRunView(runId);
      if (!v?.question) break;
      const q = v.question;
      const right = correctMeaning(q.word);
      expect(q.choices).toContain(right);
      const wrongChoice = q.choices!.find((c) => c !== right)!;
      const pickRight = n % 4 !== 0; // 10개는 일부러 오답
      const res = await svc.submitAnswer(runId, q.itemId, pickRight ? right : wrongChoice);
      expect(res.isCorrect).toBe(pickRight);
      expect(res.correctMeaning).toBe(right);
      if (pickRight) correct++;
    }
    expect(correct).toBe(30);

    const result = await svc.getResult(runId);
    expect(result).toMatchObject({ total: 40, correct: 30, wrong: 10 });
    expect(result!.wrongItems).toHaveLength(10);
    for (const w of result!.wrongItems) expect(w.meaning).toBe(correctMeaning(w.word));
  });

  it("보기에 없는 답은 거부하고, 같은 문제의 재제출은 첫 결과를 유지한다", async () => {
    const runId = await svc.startQuiz(weekId, "mcq");
    const q = (await svc.getRunView(runId))!.question!;
    await expect(svc.submitAnswer(runId, q.itemId, "보기에 없음")).rejects.toThrow();
    const right = correctMeaning(q.word);
    const first = await svc.submitAnswer(runId, q.itemId, right);
    const second = await svc.submitAnswer(runId, q.itemId, q.choices!.find((c) => c !== right)!);
    expect(first.isCorrect).toBe(true);
    expect(second.isCorrect).toBe(true); // 이미 제출됨
    expect((await svc.getRunView(runId))!.answered).toBe(1);
  });
});

describe("주관식 판정", () => {
  it("여러 뜻 중 하나만 정확히 맞으면 정답, 부분 일치는 오답", async () => {
    const runId = await svc.startQuiz(weekId, "short");
    const q = (await svc.getRunView(runId))!.question!;
    expect(q.choices).toBeNull();
    const n = q.word.replace("word", "");
    expect((await svc.submitAnswer(runId, q.itemId, `뜻${n}-나`)).isCorrect).toBe(true);

    const q2 = (await svc.getRunView(runId))!.question!;
    const n2 = q2.word.replace("word", "");
    expect((await svc.submitAnswer(runId, q2.itemId, `뜻${n2}`)).isCorrect).toBe(false);
  });
});

describe("회차 누적과 주차 리셋", () => {
  it("이미 출제된 단어는 이후 회차에서 제외되고, 400개를 모두 쓰면 처음으로 돌아간다", async () => {
    // 앞선 테스트에서 만든 미완료 run들은 이 주차의 단어를 일부 점유한 상태다.
    const before = (await svc.listWeeks())[0];
    expect(before.used.mcq).toBeGreaterThan(0);
    const shortUsedBefore = before.used.short; // 주관식 풀은 아래 객관식 소진·리셋과 무관해야 한다
    expect(shortUsedBefore).toBeGreaterThan(0);

    // 현재 사이클이 소진될 때까지 객관식으로 계속 푼다.
    const seen = new Map<string, number>(); // 단어 → 이번 사이클에서 출제된 횟수 (이전 점유분 제외하고 셈)
    let runs = 0;
    for (;;) {
      const week = (await svc.listWeeks())[0];
      if (week.used.mcq >= week.total) break;
      const { asked } = await playRun("mcq", (w) => correctMeaning(w));
      runs++;
      for (const w of asked) seen.set(w, (seen.get(w) ?? 0) + 1);
      expect(runs).toBeLessThan(30); // 무한 루프 방지
    }
    // 같은 회차 안에서 단어가 중복 출제되지 않았다
    for (const count of seen.values()) expect(count).toBe(1);

    // 사이클이 소진된 상태. 다음 시작은 사이클을 올려 처음부터.
    const exhausted = (await svc.listWeeks())[0];
    expect(exhausted.used.mcq).toBe(400);
    expect(exhausted.cycle.mcq).toBe(1);

    const { asked } = await playRun("mcq", (w) => correctMeaning(w));
    expect(asked).toHaveLength(40);
    const afterReset = (await svc.listWeeks())[0];
    expect(afterReset.cycle.mcq).toBe(2);
    expect(afterReset.used.mcq).toBe(40);
    // 객관식이 400개를 모두 써서 리셋돼도 주관식의 사이클과 진행은 그대로다.
    expect(afterReset.cycle.short).toBe(1);
    expect(afterReset.used.short).toBe(shortUsedBefore);
  });
});

describe("객관식과 주관식은 별개의 단어 풀을 쓴다", () => {
  // 앞선 테스트와 섞이지 않도록 새 주차를 쓴다. 40개짜리 주차라서 한 회차가 곧 풀 전체다(결정적으로 검증 가능).
  const small = rows.slice(0, 40);
  const firstMeaning = (word: string) => `뜻${word.replace("word", "")}-가`;

  async function play(weekId: number, mode: "mcq" | "short", stopAfter = Infinity) {
    const runId = await svc.startQuiz(weekId, mode);
    const asked: string[] = [];
    while (asked.length < stopAfter) {
      const view = await svc.getRunView(runId);
      if (!view?.question) break;
      const q = view.question;
      asked.push(q.word);
      // 객관식은 정답 보기, 주관식은 여러 뜻 중 첫 번째 뜻을 낸다.
      const answer = mode === "mcq" ? correctMeaning(q.word) : firstMeaning(q.word);
      expect((await svc.submitAnswer(runId, q.itemId, answer)).isCorrect).toBe(true);
    }
    return { runId, asked };
  }

  it("한 모드가 단어를 모두 써도 다른 모드는 같은 단어를 다시 출제받고, 사이클도 따로 돈다", async () => {
    const { weekId: w } = await svc.importWeek("2026-12-14", small);
    const get = async () => (await svc.listWeeks()).find((x) => x.id === w)!;

    const mcq1 = (await play(w, "mcq")).asked;
    expect(mcq1).toHaveLength(40);
    expect(await get()).toMatchObject({ used: { mcq: 40, short: 0 }, cycle: { mcq: 1, short: 1 } });

    // 주관식은 객관식에서 이미 쓴 단어 40개를 그대로 다시 받는다(공유 풀이라면 불가능하다).
    const short1 = (await play(w, "short")).asked;
    expect([...short1].sort()).toEqual([...mcq1].sort());
    expect(await get()).toMatchObject({ used: { mcq: 40, short: 40 }, cycle: { mcq: 1, short: 1 } });

    // 객관식만 다시 시작하면 객관식 사이클만 올라간다.
    expect((await play(w, "mcq")).asked).toHaveLength(40);
    expect(await get()).toMatchObject({ used: { mcq: 40, short: 40 }, cycle: { mcq: 2, short: 1 } });
  });

  it("다른 모드의 풀던 퀴즈가 있어도 그 문제들은 이 모드에서 제외되지 않는다", async () => {
    const { weekId: w } = await svc.importWeek("2026-12-21", small);
    const mcq = await play(w, "mcq", 39); // 39문제만 풀고 진행 중으로 남겨 둔다
    expect((await svc.getRunView(mcq.runId))!.finished).toBe(false);

    const short = await play(w, "short");
    expect(short.runId).not.toBe(mcq.runId);
    expect(new Set(short.asked).size).toBe(40); // 객관식이 점유한 단어까지 40개 전부 출제된다
    const week = (await svc.listWeeks()).find((x) => x.id === w)!;
    expect(week.used).toEqual({ mcq: 40, short: 40 });
    expect(week.inProgress.map((r) => r.mode)).toEqual(["mcq"]);
  });
});

describe("주차별 퀴즈 리셋(관리자 메뉴)", () => {
  const small = rows.slice(0, 40);
  const firstMeaning = (word: string) => `뜻${word.replace("word", "")}-가`;
  const get = async (w: number) => (await svc.listWeeks()).find((x) => x.id === w)!;

  async function playAll(weekId: number, mode: "mcq" | "short") {
    const runId = await svc.startQuiz(weekId, mode);
    for (;;) {
      const v = await svc.getRunView(runId);
      if (!v?.question) break;
      const q = v.question;
      await svc.submitAnswer(runId, q.itemId, mode === "mcq" ? correctMeaning(q.word) : firstMeaning(q.word));
    }
    return runId;
  }

  it("지정한 모드만 처음으로 되돌리고, 풀던 퀴즈는 지우되 끝난 퀴즈의 결과는 남긴다", async () => {
    const { weekId: w } = await svc.importWeek("2026-12-28", small);
    const finishedMcq = await playAll(w, "mcq");
    const finishedShort = await playAll(w, "short");
    // 객관식을 한 번 더 시작해 풀던 상태로 둔다(이때 객관식 풀이 소진돼 사이클이 2가 된다).
    const runningMcq = await svc.startQuiz(w, "mcq");
    const q1 = (await svc.getRunView(runningMcq))!.question!;
    await svc.submitAnswer(runningMcq, q1.itemId, correctMeaning(q1.word)); // 1문제만 풀고 진행 중으로 둔다
    expect((await get(w)).inProgress).toEqual([{ runId: runningMcq, mode: "mcq", answered: 1, total: 40 }]);
    expect(await get(w)).toMatchObject({ used: { mcq: 40, short: 40 }, cycle: { mcq: 2, short: 1 } });

    await svc.resetWeek(w, ["mcq"]);

    // 객관식만 비워진다. 주관식은 그대로.
    expect(await get(w)).toMatchObject({ used: { mcq: 0, short: 40 }, cycle: { mcq: 3, short: 1 } });
    expect((await get(w)).inProgress).toEqual([]);
    // 풀던 객관식 퀴즈는 삭제됐고, 끝난 퀴즈의 결과는 그대로 읽힌다.
    expect(await svc.getRunView(runningMcq)).toBeNull();
    expect(await svc.getResult(finishedMcq)).toMatchObject({ total: 40, correct: 40 });
    expect(await svc.getResult(finishedShort)).toMatchObject({ total: 40, correct: 40 });

    // 리셋 후에는 전체 풀에서 다시 출제된다.
    const again = await svc.startQuiz(w, "mcq");
    expect((await svc.getRunView(again))!.total).toBe(40);
    expect((await get(w)).used.mcq).toBe(40);
  });

  it("'모두 리셋'은 두 모드를 함께 되돌리고, 없는 주차는 오류다", async () => {
    const { weekId: w } = await svc.importWeek("2027-01-04", small);
    await playAll(w, "mcq");
    await playAll(w, "short");
    await svc.resetWeek(w, ["mcq", "short"]);
    expect(await get(w)).toMatchObject({ used: { mcq: 0, short: 0 }, cycle: { mcq: 2, short: 2 } });
    await expect(svc.resetWeek(999999, ["mcq"])).rejects.toThrow();
  });
});

describe("단어장 삭제(관리자 메뉴)", () => {
  const small = rows.slice(0, 40);
  const get = async (w: number) => (await svc.listWeeks()).find((x) => x.id === w);

  it("목록은 최신순(시작 월요일이 늦은 순)으로 나온다", async () => {
    await svc.importWeek("2027-02-01", small);
    await svc.importWeek("2026-10-05", small);
    await svc.importWeek("2027-03-01", small);
    const dates = (await svc.listWeeks()).map((w) => w.startDate);
    expect(dates.length).toBeGreaterThanOrEqual(3);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(dates[0]).toBe("2027-03-01");
  });

  it("삭제하면 단어·퀴즈 기록·문항이 함께 지워지고, 지운 개수를 돌려준다. 다른 주차는 그대로다", async () => {
    const { weekId: target } = await svc.importWeek("2027-04-05", small);
    const { weekId: other } = await svc.importWeek("2027-04-12", small);

    // 대상 주차: 끝난 퀴즈 1개(객관식) + 풀던 퀴즈 1개(주관식)
    const finished = await svc.startQuiz(target, "mcq");
    for (;;) {
      const v = await svc.getRunView(finished);
      if (!v?.question) break;
      await svc.submitAnswer(finished, v.question.itemId, correctMeaning(v.question.word));
    }
    const running = await svc.startQuiz(target, "short");
    expect((await get(target))!.runCount).toBe(2);

    // 다른 주차에도 퀴즈 기록을 하나 만들어 둔다.
    const otherRun = await svc.startQuiz(other, "mcq");

    const deleted = await svc.deleteWeek(target);
    expect(deleted).toEqual({ startDate: "2027-04-05", words: 40, runs: 2 });

    expect(await get(target)).toBeUndefined();
    expect(await svc.getRunView(finished)).toBeNull();
    expect(await svc.getResult(finished)).toBeNull();
    expect(await svc.getRunView(running)).toBeNull();
    await expect(svc.startQuiz(target, "mcq")).rejects.toThrow();

    // 다른 주차는 단어도 퀴즈 기록도 그대로다.
    expect(await get(other)).toMatchObject({ total: 40, runCount: 1 });
    expect((await svc.getRunView(otherRun))!.total).toBe(40);
  });

  it("같은 시작일을 삭제한 뒤에는 다시 등록할 수 있다", async () => {
    const { weekId } = await svc.importWeek("2027-05-03", small);
    await svc.deleteWeek(weekId);
    const again = await svc.importWeek("2027-05-03", small);
    expect(again.weekId).not.toBe(weekId);
    expect(await get(again.weekId)).toMatchObject({ total: 40, runCount: 0 });
  });

  it("없는(이미 삭제된) 주차를 지우면 오류", async () => {
    const { weekId } = await svc.importWeek("2027-06-07", small);
    await svc.deleteWeek(weekId);
    await expect(svc.deleteWeek(weekId)).rejects.toThrow("이미 삭제되었거나");
    await expect(svc.deleteWeek(999999)).rejects.toThrow();
  });
});

describe("괄호가 있는 뜻을 주관식으로 풀기", () => {
  it("괄호 부분을 뺀 답도 정답으로 채점하고, 결과 화면에는 원문 뜻을 보여 준다", async () => {
    const { weekId: w } = await svc.importWeek("2027-07-05", [
      { no: 1, word: "ventilate", meaning: "환기하다; (의견을) 표명하다" },
      { no: 2, word: "prudent", meaning: "신중한 (조심스러운), 현명한" },
      { no: 3, word: "plain", meaning: "가" },
      { no: 4, word: "other", meaning: "나" },
    ]);
    // 단어별로 낼 답과 기대 결과. 출제 순서는 무작위라 단어 이름으로 찾아 답한다.
    const plan: Record<string, { answer: string; correct: boolean }> = {
      ventilate: { answer: "표명하다", correct: true }, // 괄호 부분을 뺀 답
      prudent: { answer: "신중한", correct: true },
      plain: { answer: "가", correct: true },
      other: { answer: "표명", correct: false }, // 부분 일치는 오답
    };
    const runId = await svc.startQuiz(w, "short");
    for (;;) {
      const v = await svc.getRunView(runId);
      if (!v?.question) break;
      const step = plan[v.question.word];
      const res = await svc.submitAnswer(runId, v.question.itemId, step.answer);
      expect(res.isCorrect).toBe(step.correct);
    }
    const result = await svc.getResult(runId);
    expect(result).toMatchObject({ total: 4, correct: 3, wrong: 1 });
    expect(result!.wrongItems).toEqual([{ word: "other", meaning: "나", userAnswer: "표명" }]);
  });
});

describe("틀린 단어 복습", () => {
  const small = rows.slice(0, 40);
  const get = async (w: number) => (await svc.listWeeks()).find((x) => x.id === w)!;
  const firstMeaning = (word: string) => `뜻${word.replace("word", "")}-가`;
  const rightAnswer = (mode: "mcq" | "short", word: string) => (mode === "mcq" ? correctMeaning(word) : firstMeaning(word));

  /** 퀴즈 한 회차를 끝까지 푼다. wrongCount개는 일부러 틀리고, 틀린 단어와 전체 출제 단어를 돌려준다. */
  async function play(runId: number, mode: "mcq" | "short", wrongCount: number) {
    const wrongWords: string[] = [];
    const asked: string[] = [];
    for (let n = 0; ; n++) {
      const v = await svc.getRunView(runId);
      if (!v?.question) break;
      const q = v.question;
      asked.push(q.word);
      const wrong = n < wrongCount;
      let answer = rightAnswer(mode, q.word);
      if (wrong) {
        answer = mode === "mcq" ? q.choices!.find((c) => c !== answer)! : "틀린답";
        wrongWords.push(q.word);
      }
      expect((await svc.submitAnswer(runId, q.itemId, answer)).isCorrect).toBe(!wrong);
    }
    return { wrongWords, asked };
  }

  it("오답 목록은 모드별로 분리되고, 복습 회차는 그 오답만 출제하며 일반 퀴즈의 진행에 영향을 주지 않는다", async () => {
    const { weekId: w } = await svc.importWeek("2027-08-02", small);
    const normal = await svc.startQuiz(w, "mcq");
    const { wrongWords } = await play(normal, "mcq", 10);
    expect(wrongWords).toHaveLength(10);

    const before = await get(w);
    expect(before.wrong).toEqual({ mcq: 10, short: 0 });
    expect(before.used).toEqual({ mcq: 40, short: 0 });

    // 주관식에는 오답이 없으므로 복습할 수 없다.
    await expect(svc.startReview(w, "short")).rejects.toThrow("복습할 오답이 없습니다");

    // 객관식 복습: 출제 단어 = 현재 오답 전부, 보기 4개, kind = review
    const review = await svc.startReview(w, "mcq");
    expect(review).not.toBe(normal);
    const view = await svc.getRunView(review);
    expect(view).toMatchObject({ kind: "review", mode: "mcq", total: 10, answered: 0, finished: false });
    expect(view!.question!.choices).toHaveLength(4);

    // 진행 중인 복습은 이어서 푼다(새로 만들지 않는다).
    expect(await svc.startReview(w, "mcq")).toBe(review);

    // 복습은 출제 진행·사이클·이어풀기에 반영되지 않는다.
    const during = await get(w);
    expect(during.used).toEqual({ mcq: 40, short: 0 });
    expect(during.cycle).toEqual({ mcq: 1, short: 1 });
    expect(during.inProgress).toEqual([]);
    expect(during.reviewInProgress).toEqual([{ runId: review, mode: "mcq", answered: 0, total: 10 }]);

    // 복습 회차의 단어 집합이 오답 단어 집합과 같다.
    const { asked } = await play(review, "mcq", 4); // 6개 맞히고 4개 틀린다
    expect([...asked].sort()).toEqual([...wrongWords].sort());
  });

  it("복습에서 맞히면 오답 목록에서 빠지고 틀리면 남는다. 결과 화면은 남은 오답 수를 보여 준다", async () => {
    const { weekId: w } = await svc.importWeek("2027-08-09", small);
    await play(await svc.startQuiz(w, "mcq"), "mcq", 8);
    expect((await get(w)).wrong.mcq).toBe(8);

    // 첫 복습: 8개 중 3개 틀림 → 5개는 목록에서 빠진다.
    const review1 = await svc.startReview(w, "mcq");
    const r1 = await play(review1, "mcq", 3);
    expect(await svc.getResult(review1)).toMatchObject({
      kind: "review",
      total: 8,
      correct: 5,
      wrong: 3,
      remainingWrong: 3,
    });
    expect((await get(w)).wrong.mcq).toBe(3);
    expect((await get(w)).reviewInProgress).toEqual([]);

    // 두 번째 복습은 방금 틀린 3개만 출제한다.
    const review2 = await svc.startReview(w, "mcq");
    expect(review2).not.toBe(review1);
    const r2 = await play(review2, "mcq", 0);
    expect([...r2.asked].sort()).toEqual([...r1.wrongWords].sort());

    // 모두 맞혔으니 오답이 없고, 더는 복습할 수 없다.
    expect((await get(w)).wrong.mcq).toBe(0);
    expect(await svc.getResult(review2)).toMatchObject({ remainingWrong: 0 });
    await expect(svc.startReview(w, "mcq")).rejects.toThrow("복습할 오답이 없습니다");
  });

  it("일반 퀴즈에서 나중에 맞혀도 오답 목록에서 빠진다(가장 최근 답 기준)", async () => {
    const { weekId: w } = await svc.importWeek("2027-08-16", small);
    await play(await svc.startQuiz(w, "mcq"), "mcq", 5);
    expect((await get(w)).wrong.mcq).toBe(5);

    // 풀을 모두 썼으니 리셋 없이도 다음 퀴즈는 사이클 2로 전체 단어를 다시 출제한다. 전부 맞힌다.
    const second = await svc.startQuiz(w, "mcq");
    expect((await svc.getRunView(second))!.kind).toBe("normal");
    await play(second, "mcq", 0);
    expect((await get(w)).wrong.mcq).toBe(0);
  });

  it("모드별로 독립: 주관식에서 틀린 단어는 주관식 복습 대상일 뿐 객관식 복습 대상이 아니다", async () => {
    const { weekId: w } = await svc.importWeek("2027-08-23", small);
    await play(await svc.startQuiz(w, "short"), "short", 3);
    expect((await get(w)).wrong).toEqual({ mcq: 0, short: 3 });
    await expect(svc.startReview(w, "mcq")).rejects.toThrow("복습할 오답이 없습니다");

    const review = await svc.startReview(w, "short");
    const view = await svc.getRunView(review);
    expect(view).toMatchObject({ kind: "review", mode: "short", total: 3 });
    expect(view!.question!.choices).toBeNull(); // 주관식 복습은 보기가 없다
  });

  it("주차 리셋은 오답 목록과 복습 회차를 지우지 않는다. 주차를 삭제하면 복습 기록도 함께 지워진다", async () => {
    const { weekId: w } = await svc.importWeek("2027-08-30", small);
    await play(await svc.startQuiz(w, "mcq"), "mcq", 3);
    const review = await svc.startReview(w, "mcq"); // 풀던 복습으로 남겨 둔다

    await svc.resetWeek(w, ["mcq", "short"]);
    const afterReset = await get(w);
    expect(afterReset.used).toEqual({ mcq: 0, short: 0 }); // 출제 풀은 되돌려졌다
    expect(afterReset.wrong.mcq).toBe(3); // 오답 목록은 그대로
    expect(afterReset.reviewInProgress.map((r) => r.runId)).toEqual([review]); // 풀던 복습도 그대로
    expect(await svc.getRunView(review)).not.toBeNull();

    // 복습 기록도 삭제 모달의 퀴즈 기록 수에 포함되고, 주차 삭제 시 연쇄로 지워진다.
    expect(afterReset.runCount).toBe(2); // 일반 1 + 복습 1
    expect(await svc.deleteWeek(w)).toMatchObject({ words: 40, runs: 2 });
    expect(await svc.getRunView(review)).toBeNull();
  });

  it("리셋 뒤에 복습 회차가 있어도 일반 퀴즈의 출제 후보에서 복습 단어가 빠지지 않는다", async () => {
    const { weekId: w } = await svc.importWeek("2027-09-13", small);
    await play(await svc.startQuiz(w, "mcq"), "mcq", 6);
    await svc.resetWeek(w, ["mcq"]); // 사이클 2: 출제 풀은 비워지고 오답 6개는 남는다
    const review = await svc.startReview(w, "mcq"); // 복습 회차도 사이클 2로 기록된다
    expect((await get(w)).used.mcq).toBe(0);

    const next = await svc.startQuiz(w, "mcq");
    expect(next).not.toBe(review);
    // 복습 단어 6개가 후보에서 빠지면 34문제가 된다. 40개 전부가 후보여야 한다.
    expect((await svc.getRunView(next))!.total).toBe(40);
  });

  it("복습 회차는 일반 퀴즈의 이어풀기·출제 후보에 끼어들지 않는다", async () => {
    const { weekId: w } = await svc.importWeek("2027-09-06", small);
    const normal = await svc.startQuiz(w, "mcq");
    await play(normal, "mcq", 4);
    const review = await svc.startReview(w, "mcq"); // 풀던 복습(진행 중)
    expect(await get(w)).toMatchObject({ used: { mcq: 40, short: 0 } });

    // 일반 퀴즈를 시작하면 풀던 복습을 이어받지 않고 새 일반 회차를 만든다(풀을 모두 썼으니 사이클 2).
    const next = await svc.startQuiz(w, "mcq");
    expect(next).not.toBe(review);
    expect((await svc.getRunView(next))!.kind).toBe("normal");
    const week = await get(w);
    expect(week.cycle.mcq).toBe(2);
    expect(week.inProgress).toEqual([{ runId: next, mode: "mcq", answered: 0, total: 40 }]);
    expect(week.reviewInProgress.map((r) => r.runId)).toEqual([review]);
  });
});
