// 서비스 계층 통합 테스트: 기본은 메모리 PGlite로 실제 SQL을 돌린다.
//
// TEST_DATABASE_URL을 주면 그 Postgres(예: Neon)로 돌린다. 이때는 반드시 전용 스키마(quiz_test)를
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

describe("객관식과 주관식은 하나의 단어 풀을 공유한다", () => {
  // 앞선 테스트와 섞이지 않도록 새 주차를 쓴다.
  const firstMeaning = (word: string) => `뜻${word.replace("word", "")}-가`;

  async function play(weekId: number, mode: "mcq" | "short") {
    const runId = await svc.startQuiz(weekId, mode);
    const asked: string[] = [];
    for (;;) {
      const view = await svc.getRunView(runId);
      if (!view?.question) break;
      const q = view.question;
      asked.push(q.word);
      // 객관식은 정답 보기, 주관식은 여러 뜻 중 첫 번째 뜻을 낸다.
      const answer = mode === "mcq" ? correctMeaning(q.word) : firstMeaning(q.word);
      expect((await svc.submitAnswer(runId, q.itemId, answer)).isCorrect).toBe(true);
    }
    return asked;
  }

  it("한 모드에서 출제된 단어는 다른 모드에서 다시 나오지 않고, 진행 수는 모드와 무관하게 누적된다", async () => {
    const { weekId: w } = await svc.importWeek("2026-12-14", rows);
    const usedOf = async () => (await svc.listWeeks()).find((x) => x.id === w)!.used;

    const mcq1 = await play(w, "mcq");
    expect(await usedOf()).toBe(40);

    const short1 = await play(w, "short");
    expect(await usedOf()).toBe(80);
    expect(short1.filter((x) => mcq1.includes(x))).toEqual([]);

    const mcq2 = await play(w, "mcq");
    expect(await usedOf()).toBe(120);
    expect(mcq2.filter((x) => mcq1.includes(x) || short1.includes(x))).toEqual([]);

    const short2 = await play(w, "short");
    expect(short2.filter((x) => [...mcq1, ...short1, ...mcq2].includes(x))).toEqual([]);

    // 이 주차를 두 모드로 번갈아 풀어 400개를 모두 소진하면 사이클이 리셋된다. 매번 서로 겹치지 않아야 한다.
    const seen = new Set([...mcq1, ...short1, ...mcq2, ...short2]);
    let mode: "mcq" | "short" = "mcq";
    while ((await usedOf()) < 400) {
      for (const word of await play(w, mode)) {
        expect(seen.has(word)).toBe(false);
        seen.add(word);
      }
      mode = mode === "mcq" ? "short" : "mcq";
    }
    expect(seen.size).toBe(400);
    const week = (await svc.listWeeks()).find((x) => x.id === w)!;
    expect(week).toMatchObject({ used: 400, cycle: 1 });
  });

  it("다른 모드의 풀던 퀴즈가 있어도 그 문제들은 새 퀴즈에서 제외된다", async () => {
    const { weekId: w } = await svc.importWeek("2026-12-21", rows);
    const mcqRun = await svc.startQuiz(w, "mcq"); // 풀지 않고 남겨 둔다
    const reserved = new Set<string>();
    for (;;) {
      // 문제는 하나씩 풀어야 다음 문제가 보이므로, 39문제를 풀면서 단어를 기록한다.
      const v = await svc.getRunView(mcqRun);
      if (!v?.question) break;
      reserved.add(v.question.word);
      await svc.submitAnswer(mcqRun, v.question.itemId, correctMeaning(v.question.word));
      if (reserved.size === 39) break; // 마지막 1문제는 남겨 둔다(진행 중 상태)
    }
    expect((await svc.getRunView(mcqRun))!.finished).toBe(false);

    const shortRun = await svc.startQuiz(w, "short");
    expect(shortRun).not.toBe(mcqRun);
    const asked: string[] = [];
    for (;;) {
      const v = await svc.getRunView(shortRun);
      if (!v?.question) break;
      asked.push(v.question.word);
      await svc.submitAnswer(shortRun, v.question.itemId, firstMeaning(v.question.word));
    }
    const remainingMcq = (await svc.getRunView(mcqRun))!.question!.word; // 남겨 둔 1문제
    expect(asked).toHaveLength(40);
    expect(asked.filter((x) => reserved.has(x) || x === remainingMcq)).toEqual([]);
  });
});
