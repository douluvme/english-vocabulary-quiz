// 서비스 계층 통합 테스트: 메모리 PGlite로 실제 SQL을 돌린다. (DATABASE_URL 없이)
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
  delete process.env.DATABASE_URL;
  process.env.PGLITE_DIR = "memory://";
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
    expect(weeks[0]).toMatchObject({ startDate: "2026-12-07", total: 400, used: 0, cycle: 1 });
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
    const usedBefore = before.used;
    expect(usedBefore).toBeGreaterThan(0);

    // 현재 사이클이 소진될 때까지 객관식으로 계속 푼다.
    const seen = new Map<string, number>(); // 단어 → 이번 사이클에서 출제된 횟수 (이전 점유분 제외하고 셈)
    let runs = 0;
    for (;;) {
      const week = (await svc.listWeeks())[0];
      if (week.used >= week.total) break;
      const { asked } = await playRun("mcq", (w) => correctMeaning(w));
      runs++;
      for (const w of asked) seen.set(w, (seen.get(w) ?? 0) + 1);
      expect(runs).toBeLessThan(30); // 무한 루프 방지
    }
    // 같은 회차 안에서 단어가 중복 출제되지 않았다
    for (const count of seen.values()) expect(count).toBe(1);

    // 사이클이 소진된 상태. 다음 시작은 사이클을 올려 처음부터.
    const exhausted = (await svc.listWeeks())[0];
    expect(exhausted.used).toBe(400);
    expect(exhausted.cycle).toBe(1);

    const { asked } = await playRun("mcq", (w) => correctMeaning(w));
    expect(asked).toHaveLength(40);
    const afterReset = (await svc.listWeeks())[0];
    expect(afterReset.cycle).toBe(2);
    expect(afterReset.used).toBe(40);
  });
});
