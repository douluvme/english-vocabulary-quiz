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
