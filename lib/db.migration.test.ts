// 스키마 마이그레이션 테스트: 예전 스키마(주차당 cycle 하나)로 만든 DB를 새 코드가 열었을 때
// 데이터가 보존되고 모드별 사이클로 옮겨지는지 확인한다. (파일 PGlite, 임시 폴더)
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// 모드별 사이클이 생기기 전의 스키마(커밋 a0d51db 시점) 그대로.
const OLD_SCHEMA = `
CREATE TABLE weeks (
  id SERIAL PRIMARY KEY,
  start_date DATE NOT NULL UNIQUE,
  cycle INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_key TEXT
);
CREATE TABLE words (
  id SERIAL PRIMARY KEY,
  week_id INT NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  no INT NOT NULL, word TEXT NOT NULL, meaning_raw TEXT NOT NULL, meanings JSONB NOT NULL
);
CREATE TABLE quiz_runs (
  id SERIAL PRIMARY KEY,
  week_id INT NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  cycle INT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('mcq', 'short')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE TABLE quiz_run_items (
  id SERIAL PRIMARY KEY,
  run_id INT NOT NULL REFERENCES quiz_runs(id) ON DELETE CASCADE,
  word_id INT NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  ord INT NOT NULL, choices JSONB, user_answer TEXT, is_correct BOOLEAN, answered_at TIMESTAMPTZ
);
`;

let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "quiz-migration-"));
  const old = new PGlite(dir);
  await old.waitReady;
  await old.exec(OLD_SCHEMA);
  // 두 모드가 공유 사이클 2까지 진행된 주차 하나와, 사이클 1인 주차 하나.
  await old.exec(`
    INSERT INTO weeks (start_date, cycle) VALUES ('2026-11-30', 2), ('2026-12-07', 1);
    INSERT INTO words (week_id, no, word, meaning_raw, meanings)
      VALUES (1, 401, 'antipathy', '반감, 혐오', '["반감","혐오"]'), (1, 402, 'prudent', '신중한', '["신중한"]');
    INSERT INTO quiz_runs (week_id, cycle, mode, finished_at) VALUES (1, 1, 'mcq', now()), (1, 2, 'short', NULL);
    INSERT INTO quiz_run_items (run_id, word_id, ord) VALUES (1, 1, 1), (1, 2, 2), (2, 1, 1);
  `);
  await old.close();

  delete process.env.DATABASE_URL;
  process.env.PGLITE_DIR = dir;
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("예전 스키마 → 모드별 사이클 마이그레이션", () => {
  it("예전 cycle 값을 두 모드에 복사하고 기존 데이터를 그대로 보존한다", async () => {
    const { getDb } = await import("./db");
    const db = await getDb();

    const weeks = await db.query<{ start_date: string; cycle_mcq: number; cycle_short: number; cycle: number }>(
      "SELECT start_date::text, cycle_mcq, cycle_short, cycle FROM weeks ORDER BY id",
    );
    expect(weeks).toEqual([
      { start_date: "2026-11-30", cycle_mcq: 2, cycle_short: 2, cycle: 2 },
      { start_date: "2026-12-07", cycle_mcq: 1, cycle_short: 1, cycle: 1 }, // 예전 cycle 컬럼은 남겨 둔다
    ]);

    // 단어·풀이 기록이 그대로 있다.
    expect((await db.query("SELECT id FROM words")).length).toBe(2);
    expect((await db.query("SELECT id FROM quiz_runs")).length).toBe(2);
    expect((await db.query("SELECT id FROM quiz_run_items")).length).toBe(3);

    // 복습 구분 컬럼(kind)이 생기고, 기존 퀴즈 기록은 모두 일반 퀴즈('normal')가 된다.
    const kinds = await db.query<{ kind: string }>("SELECT kind FROM quiz_runs ORDER BY id");
    expect(kinds.map((r) => r.kind)).toEqual(["normal", "normal"]);

    // 새 서비스 코드가 옮겨진 DB를 바로 읽을 수 있다: 주관식(사이클 2)은 단어 1개 사용, 객관식(사이클 2)은 아직 0개.
    const svc = await import("./service");
    const w = (await svc.listWeeks()).find((x) => x.startDate === "2026-11-30")!;
    expect(w.cycle).toEqual({ mcq: 2, short: 2 });
    expect(w.used).toEqual({ mcq: 0, short: 1 });
    expect(w.inProgress.map((r) => r.mode)).toEqual(["short"]);
    expect(w.wrong).toEqual({ mcq: 0, short: 0 }); // 옛 기록에는 답한 문항이 없어 오답이 없다
    expect(w.reviewInProgress).toEqual([]);
  });

  it("스키마를 다시 적용(재시작)해도 값이 바뀌지 않는다(멱등)", async () => {
    const { getDb, SCHEMA_SQL } = await import("./db");
    const db = await getDb();
    await db.query("UPDATE weeks SET cycle_mcq = 5 WHERE id = 1"); // 이후 리셋으로 값이 달라진 상황
    await db.exec(SCHEMA_SQL);
    await db.exec(SCHEMA_SQL);
    const rows = await db.query<{ cycle_mcq: number; cycle_short: number }>(
      "SELECT cycle_mcq, cycle_short FROM weeks WHERE id = 1",
    );
    expect(rows[0]).toEqual({ cycle_mcq: 5, cycle_short: 2 }); // 예전 cycle(2)로 되돌아가지 않는다
  });

  it("앱 테이블 4개에 RLS가 켜지고, 스키마를 다시 적용해도 유지된다", async () => {
    const { getDb, SCHEMA_SQL } = await import("./db");
    const db = await getDb();
    await db.exec(SCHEMA_SQL);
    const rows = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class
        WHERE relname IN ('weeks', 'words', 'quiz_runs', 'quiz_run_items') AND relkind = 'r' ORDER BY relname`,
    );
    expect(rows).toEqual([
      { relname: "quiz_run_items", relrowsecurity: true },
      { relname: "quiz_runs", relrowsecurity: true },
      { relname: "weeks", relrowsecurity: true },
      { relname: "words", relrowsecurity: true },
    ]);
  });
});
