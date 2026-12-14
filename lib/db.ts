// DB 접근 계층.
// - DATABASE_URL이 있으면 `pg`로 Postgres(Supabase 등)에 연결한다.
// - 없으면 개발용 임베디드 Postgres(PGlite)를 `.data/pglite`에 파일로 만들어 쓴다.
// 두 드라이버를 같은 `query`/`tx` 인터페이스로 감싸서 나머지 코드는 차이를 모른다.

export type Query = <T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<T[]>;

interface Db {
  query: Query;
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
}

export const SCHEMA_SQL = `
-- cycle_mcq / cycle_short: 객관식·주관식은 서로 별개의 단어 풀을 쓰므로 소진 후 리셋 횟수도 모드별로 센다.
CREATE TABLE IF NOT EXISTS weeks (
  id SERIAL PRIMARY KEY,
  start_date DATE NOT NULL UNIQUE,
  cycle_mcq INT NOT NULL DEFAULT 1,
  cycle_short INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS words (
  id SERIAL PRIMARY KEY,
  week_id INT NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  no INT NOT NULL,
  word TEXT NOT NULL,
  meaning_raw TEXT NOT NULL,
  meanings JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS words_week_idx ON words(week_id);
CREATE TABLE IF NOT EXISTS quiz_runs (
  id SERIAL PRIMARY KEY,
  week_id INT NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  cycle INT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('mcq', 'short')),
  -- 'review'는 틀린 단어 복습 회차. 출제 진행·사이클·이어풀기 같은 일반 퀴즈의 풀 계산에는 포함하지 않는다.
  kind TEXT NOT NULL DEFAULT 'normal' CHECK (kind IN ('normal', 'review')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS quiz_runs_week_idx ON quiz_runs(week_id);
CREATE TABLE IF NOT EXISTS quiz_run_items (
  id SERIAL PRIMARY KEY,
  run_id INT NOT NULL REFERENCES quiz_runs(id) ON DELETE CASCADE,
  word_id INT NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  ord INT NOT NULL,
  choices JSONB,
  user_answer TEXT,
  is_correct BOOLEAN,
  answered_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS quiz_run_items_run_idx ON quiz_run_items(run_id);
-- 마이그레이션: 예전 스키마(주차당 cycle 하나, 두 모드가 공유)에서 모드별 사이클로.
-- 예전 cycle 값을 두 모드에 그대로 복사한다. 기존 quiz_runs.cycle 값과 맞아서 기록이 그대로 이어진다.
-- 예전 버전 코드가 함께 돌고 있어도 깨지지 않도록 예전 cycle 컬럼은 지우지 않고 남겨 둔다(더 이상 쓰지 않음).
ALTER TABLE weeks ADD COLUMN IF NOT EXISTS cycle_mcq INT;
ALTER TABLE weeks ADD COLUMN IF NOT EXISTS cycle_short INT;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'weeks' AND column_name = 'cycle'
  ) THEN
    UPDATE weeks SET cycle_mcq = cycle WHERE cycle_mcq IS NULL;
    UPDATE weeks SET cycle_short = cycle WHERE cycle_short IS NULL;
  END IF;
END $$;
UPDATE weeks SET cycle_mcq = 1 WHERE cycle_mcq IS NULL;
UPDATE weeks SET cycle_short = 1 WHERE cycle_short IS NULL;
ALTER TABLE weeks ALTER COLUMN cycle_mcq SET DEFAULT 1;
ALTER TABLE weeks ALTER COLUMN cycle_mcq SET NOT NULL;
ALTER TABLE weeks ALTER COLUMN cycle_short SET DEFAULT 1;
ALTER TABLE weeks ALTER COLUMN cycle_short SET NOT NULL;

-- 마이그레이션: 복습 회차 구분. 기존 기록은 모두 'normal'이 된다. 예전 코드가 kind 없이 insert해도 기본값이 채워진다.
ALTER TABLE quiz_runs ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'normal' CHECK (kind IN ('normal', 'review'));

-- 보안: Supabase는 public 스키마 테이블을 anon 키로 Data API에 노출한다. RLS를 켜고 정책을 만들지 않으면 그 경로는 전부 막힌다.
-- 이 앱은 RLS를 우회하는 postgres 역할로 직접 접속하므로 동작에는 영향이 없다. 여러 번 실행해도 안전하다.
ALTER TABLE weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE words ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_run_items ENABLE ROW LEVEL SECURITY;
`;

async function createPgDb(url: string): Promise<Db> {
  const { Pool } = await import("pg");
  // 서버리스에서는 인스턴스마다 연결이 늘어나므로 풀 크기를 작게 둔다.
  const pool = new Pool({ connectionString: url, max: 3 });
  return {
    async query<T>(sql: string, params?: unknown[]) {
      const res = await pool.query(sql, params);
      return res.rows as T[];
    },
    async tx<T>(fn: (q: Query) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const q: Query = async <R>(sql: string, params?: unknown[]) =>
          (await client.query(sql, params)).rows as R[];
        const result = await fn(q);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    async exec(sql: string) {
      await pool.query(sql);
    },
  };
}

async function createPgliteDb(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.PGLITE_DIR ?? ".data/pglite";
  if (!dir.includes("://")) {
    // PGlite는 부모 폴더를 만들어 주지 않는다. (memory:// 같은 URL 형식은 제외)
    const { mkdirSync } = await import("node:fs");
    mkdirSync(dir, { recursive: true });
  }
  const lite = new PGlite(dir);
  await lite.waitReady;
  return {
    async query<T>(sql: string, params?: unknown[]) {
      const res = await lite.query(sql, params);
      return res.rows as T[];
    },
    async tx<T>(fn: (q: Query) => Promise<T>) {
      return lite.transaction(async (t) => {
        const q: Query = async <R>(sql: string, params?: unknown[]) =>
          (await t.query(sql, params)).rows as R[];
        return fn(q);
      });
    },
    async exec(sql: string) {
      await lite.exec(sql);
    },
  };
}

async function initDb(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  const db = url ? await createPgDb(url) : await createPgliteDb();
  try {
    await db.exec(SCHEMA_SQL);
  } catch {
    // 서버리스 인스턴스 여러 개가 동시에 CREATE IF NOT EXISTS를 돌리면 드물게 충돌한다. 한 번 재시도.
    await db.exec(SCHEMA_SQL);
  }
  return db;
}

// dev 서버의 HMR이 모듈을 다시 로드해도 DB 인스턴스를 하나만 쓰도록 globalThis에 보관한다.
const g = globalThis as unknown as { __quizDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  if (!g.__quizDb) {
    g.__quizDb = initDb().catch((err) => {
      g.__quizDb = undefined; // 실패했으면 다음 요청에서 다시 시도
      throw err;
    });
  }
  return g.__quizDb;
}
