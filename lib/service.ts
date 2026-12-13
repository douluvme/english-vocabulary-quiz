// 퀴즈/단어장 서버 로직. DB를 직접 다루는 코드는 모두 여기에 둔다.
import { getDb, type Query } from "./db";
import {
  QUIZ_SIZE,
  checkShortAnswer,
  makeChoices,
  pickWords,
  shuffle,
  splitMeanings,
  type ChoiceSource,
} from "./quiz";
import type { ImportRow } from "./excel";

export type Mode = "mcq" | "short";

export const MODES: readonly Mode[] = ["mcq", "short"];

/** normal: 일반 퀴즈(출제 풀·진행에 반영). review: 틀린 단어 복습(풀·진행에 반영하지 않음). */
export type RunKind = "normal" | "review";

// 객관식·주관식은 서로 별개의 단어 풀을 쓴다. 풀을 모두 쓰면 그 모드의 사이클만 올라가서 처음부터 다시 시작한다.
// 컬럼 이름은 이 상수에서만 만들어 SQL에 끼워 넣는다(사용자 입력을 쓰지 않는다).
const CYCLE_COLUMN: Record<Mode, "cycle_mcq" | "cycle_short"> = {
  mcq: "cycle_mcq",
  short: "cycle_short",
};

export interface WeekSummary {
  id: number;
  startDate: string; // YYYY-MM-DD
  total: number;
  /** 모드별로, 현재 사이클에서 이미 출제된 단어 수 */
  used: Record<Mode, number>;
  /** 모드별 사이클(1부터. 풀을 모두 쓰고 다시 시작할 때마다 +1) */
  cycle: Record<Mode, number>;
  /** 풀던 일반 퀴즈(복습 제외) */
  inProgress: { runId: number; mode: Mode; answered: number; total: number }[];
  /** 모드별 복습 대상: 그 단어의 가장 최근 답이 오답인 단어 수 */
  wrong: Record<Mode, number>;
  /** 풀던 복습 퀴즈 */
  reviewInProgress: { runId: number; mode: Mode; answered: number; total: number }[];
  /** 이 주차에 쌓인 퀴즈 기록 수(일반·복습, 끝난 것과 진행 중인 것 모두). 삭제하면 함께 지워진다. */
  runCount: number;
}

/** 등록된 주차를 최신순(시작 월요일이 늦은 순)으로 돌려준다. */
export async function listWeeks(): Promise<WeekSummary[]> {
  const db = await getDb();
  const weeks = await db.query<{
    id: number;
    start_date: string;
    cycle_mcq: number;
    cycle_short: number;
    total: number;
    used_mcq: number;
    used_short: number;
    wrong_mcq: number;
    wrong_short: number;
    run_count: number;
  }>(`
    -- 단어별 가장 최근 답(일반·복습 모두). 이 답이 오답이면 복습 대상이다.
    WITH latest AS (
      SELECT DISTINCT ON (r.week_id, r.mode, i.word_id) r.week_id, r.mode, i.is_correct
        FROM quiz_run_items i JOIN quiz_runs r ON r.id = i.run_id
       WHERE i.answered_at IS NOT NULL
       ORDER BY r.week_id, r.mode, i.word_id, i.answered_at DESC, i.id DESC
    )
    SELECT w.id, w.start_date::text AS start_date, w.cycle_mcq, w.cycle_short,
      (SELECT count(*)::int FROM words x WHERE x.week_id = w.id) AS total,
      (SELECT count(*)::int FROM quiz_runs r WHERE r.week_id = w.id) AS run_count,
      (SELECT count(DISTINCT i.word_id)::int
         FROM quiz_run_items i JOIN quiz_runs r ON r.id = i.run_id
        WHERE r.week_id = w.id AND r.kind = 'normal' AND r.mode = 'mcq' AND r.cycle = w.cycle_mcq) AS used_mcq,
      (SELECT count(DISTINCT i.word_id)::int
         FROM quiz_run_items i JOIN quiz_runs r ON r.id = i.run_id
        WHERE r.week_id = w.id AND r.kind = 'normal' AND r.mode = 'short' AND r.cycle = w.cycle_short) AS used_short,
      (SELECT count(*)::int FROM latest l WHERE l.week_id = w.id AND l.mode = 'mcq' AND l.is_correct = false) AS wrong_mcq,
      (SELECT count(*)::int FROM latest l WHERE l.week_id = w.id AND l.mode = 'short' AND l.is_correct = false) AS wrong_short
    FROM weeks w
    ORDER BY w.start_date DESC
  `);
  const runs = await db.query<{
    id: number;
    week_id: number;
    mode: Mode;
    kind: RunKind;
    cycle: number;
    answered: number;
    total: number;
  }>(`
    SELECT r.id, r.week_id, r.mode, r.kind, r.cycle,
      count(i.answered_at)::int AS answered, count(i.id)::int AS total
    FROM quiz_runs r JOIN quiz_run_items i ON i.run_id = r.id
    WHERE r.finished_at IS NULL
    GROUP BY r.id
    ORDER BY r.id
  `);
  return weeks.map((w) => {
    const cycle = { mcq: w.cycle_mcq, short: w.cycle_short };
    return {
      id: w.id,
      startDate: w.start_date,
      total: w.total,
      used: { mcq: w.used_mcq, short: w.used_short },
      cycle,
      runCount: w.run_count,
      // 현재 사이클의 풀던 일반 퀴즈만 "이어서 풀기" 대상이다(startQuiz가 재개하는 것과 같은 기준).
      inProgress: runs
        .filter((r) => r.week_id === w.id && r.kind === "normal" && r.cycle === cycle[r.mode])
        .map((r) => ({ runId: r.id, mode: r.mode, answered: r.answered, total: r.total })),
      wrong: { mcq: w.wrong_mcq, short: w.wrong_short },
      reviewInProgress: runs
        .filter((r) => r.week_id === w.id && r.kind === "review")
        .map((r) => ({ runId: r.id, mode: r.mode, answered: r.answered, total: r.total })),
    };
  });
}

/**
 * 주차의 퀴즈 진행을 처음으로 되돌린다(관리자 메뉴).
 * - 지정한 모드의 사이클을 올려서 그 모드의 "이미 출제된 단어" 기록을 비운다.
 * - 그 모드에서 풀던(끝나지 않은) 일반 퀴즈는 삭제한다. 이미 끝난 퀴즈의 기록과 결과는 남는다.
 * - 다른 모드의 진행은 건드리지 않는다. 오답 목록과 복습 퀴즈도 건드리지 않는다(리셋은 출제 풀만 되돌린다).
 */
export async function resetWeek(weekId: number, modes: readonly Mode[]): Promise<void> {
  if (modes.length === 0) return;
  const db = await getDb();
  await db.tx(async (q) => {
    const locked = await q("SELECT id FROM weeks WHERE id = $1 FOR UPDATE", [weekId]);
    if (locked.length === 0) throw new Error("존재하지 않는 주차입니다.");
    for (const mode of modes) {
      const col = CYCLE_COLUMN[mode];
      await q(`UPDATE weeks SET ${col} = ${col} + 1 WHERE id = $1`, [weekId]);
      await q(
        "DELETE FROM quiz_runs WHERE week_id = $1 AND mode = $2 AND kind = 'normal' AND finished_at IS NULL",
        [weekId, mode],
      );
    }
  });
}

export interface DeletedWeek {
  startDate: string; // YYYY-MM-DD
  words: number;
  runs: number;
}

/**
 * 주차의 단어장을 삭제한다(관리자 메뉴). 되돌릴 수 없다.
 * 단어, 퀴즈 기록(끝난 것과 진행 중인 것 모두), 문항이 외래 키의 ON DELETE CASCADE로 함께 지워진다.
 * 무엇이 지워졌는지 화면에 보여 주기 위해 삭제 전에 개수를 센다.
 */
export async function deleteWeek(weekId: number): Promise<DeletedWeek> {
  const db = await getDb();
  return db.tx(async (q) => {
    const rows = await q<{ start_date: string; words: number; runs: number }>(
      `SELECT w.start_date::text AS start_date,
         (SELECT count(*)::int FROM words x WHERE x.week_id = w.id) AS words,
         (SELECT count(*)::int FROM quiz_runs r WHERE r.week_id = w.id) AS runs
       FROM weeks w WHERE w.id = $1 FOR UPDATE`,
      [weekId],
    );
    if (rows.length === 0) throw new Error("이미 삭제되었거나 존재하지 않는 주차입니다.");
    await q("DELETE FROM weeks WHERE id = $1", [weekId]);
    return { startDate: rows[0].start_date, words: rows[0].words, runs: rows[0].runs };
  });
}

interface WordRow {
  id: number;
  word: string;
  meaning_raw: string;
  meanings: string[];
}

/**
 * 퀴즈를 시작한다.
 * - 같은 주차·같은 모드로 풀던 퀴즈가 있으면 이어서 푼다.
 * - 아니면 같은 모드의 이번 사이클에서 아직 출제되지 않은 단어 중 40개를 무작위로 뽑는다.
 *   (다른 모드에서 출제된 단어는 상관하지 않는다 — 두 모드의 풀은 별개다.)
 * - 남은 단어가 없으면(그 모드에서 400개 모두 소진) 그 모드의 사이클을 올려 처음부터 다시 시작한다.
 */
export async function startQuiz(weekId: number, mode: Mode): Promise<number> {
  const db = await getDb();
  const cycleCol = CYCLE_COLUMN[mode];
  return db.tx(async (q) => {
    const weeks = await q<{ id: number; cycle: number }>(
      `SELECT id, ${cycleCol} AS cycle FROM weeks WHERE id = $1 FOR UPDATE`,
      [weekId],
    );
    if (weeks.length === 0) throw new Error("존재하지 않는 주차입니다.");
    let cycle = weeks[0].cycle;

    const existing = await q<{ id: number }>(
      `SELECT id FROM quiz_runs
        WHERE week_id = $1 AND cycle = $2 AND mode = $3 AND kind = 'normal' AND finished_at IS NULL
        ORDER BY id DESC LIMIT 1`,
      [weekId, cycle, mode],
    );
    if (existing.length > 0) return existing[0].id;

    const allWords = await q<WordRow>(
      "SELECT id, word, meaning_raw, meanings FROM words WHERE week_id = $1 ORDER BY no, id",
      [weekId],
    );
    if (allWords.length === 0) throw new Error("이 주차에는 단어가 없습니다.");

    // 객관식·주관식은 별개의 단어 풀을 쓴다. 그래서 같은 모드(r.mode = $3)의 회차에서 출제된 단어만 제외한다
    // (아직 풀지 않은 문제 포함). 다른 모드에서 쓴 단어와 복습 회차(kind = 'review')는 제외 대상이 아니다.
    const loadCandidates = async () =>
      q<{ word_id: number }>(
        `SELECT DISTINCT i.word_id FROM quiz_run_items i
           JOIN quiz_runs r ON r.id = i.run_id
          WHERE r.week_id = $1 AND r.cycle = $2 AND r.mode = $3 AND r.kind = 'normal'`,
        [weekId, cycle, mode],
      ).then((used) => {
        const usedSet = new Set(used.map((u) => u.word_id));
        return allWords.filter((w) => !usedSet.has(w.id));
      });

    let candidates = await loadCandidates();
    if (candidates.length === 0) {
      // 이 모드에서 주차의 단어를 모두 사용했으므로 이 모드만 처음 상태로 되돌린다.
      cycle += 1;
      await q(`UPDATE weeks SET ${cycleCol} = $2 WHERE id = $1`, [weekId, cycle]);
      candidates = allWords;
    }

    return insertRun(q, { weekId, cycle, mode, kind: "normal", words: pickWords(candidates, QUIZ_SIZE), pool: allWords });
  });
}

/** 퀴즈 회차(run)와 문항을 만든다. 객관식이면 보기를 함께 만들어 저장한다. 일반 퀴즈와 복습이 공용으로 쓴다. */
async function insertRun(
  q: Query,
  p: { weekId: number; cycle: number; mode: Mode; kind: RunKind; words: readonly WordRow[]; pool: readonly ChoiceSource[] },
): Promise<number> {
  const runs = await q<{ id: number }>(
    "INSERT INTO quiz_runs (week_id, cycle, mode, kind) VALUES ($1, $2, $3, $4) RETURNING id",
    [p.weekId, p.cycle, p.mode, p.kind],
  );
  const runId = runs[0].id;
  for (let i = 0; i < p.words.length; i++) {
    const w = p.words[i];
    const choices = p.mode === "mcq" ? makeChoices(w, p.pool) : null;
    await q("INSERT INTO quiz_run_items (run_id, word_id, ord, choices) VALUES ($1, $2, $3, $4::jsonb)", [
      runId,
      w.id,
      i + 1,
      choices ? JSON.stringify(choices) : null,
    ]);
  }
  return runId;
}

/**
 * 복습 대상 단어 id: 그 주차·모드에서 단어의 가장 최근 답이 오답인 것.
 * 일반 퀴즈와 복습의 답을 모두 본다. 그래서 어디서든 맞히면 목록에서 빠지고, 틀리면 남는다. 별도 테이블 없이 기록에서 계산한다.
 */
async function loadWrongWordIds(q: Query, weekId: number, mode: Mode): Promise<number[]> {
  const rows = await q<{ word_id: number }>(
    `SELECT t.word_id FROM (
       SELECT DISTINCT ON (i.word_id) i.word_id, i.is_correct
         FROM quiz_run_items i JOIN quiz_runs r ON r.id = i.run_id
        WHERE r.week_id = $1 AND r.mode = $2 AND i.answered_at IS NOT NULL
        ORDER BY i.word_id, i.answered_at DESC, i.id DESC
     ) t WHERE t.is_correct = false`,
    [weekId, mode],
  );
  return rows.map((r) => r.word_id);
}

/**
 * 틀린 단어 복습을 시작한다(그 주차·모드).
 * - 같은 주차·모드로 풀던 복습이 있으면 이어서 푼다.
 * - 아니면 현재 오답 단어 전부를 섞어 한 회차로 출제한다.
 * - 복습 회차는 일반 퀴즈의 출제 풀·진행·사이클에 반영되지 않는다(kind = 'review').
 */
export async function startReview(weekId: number, mode: Mode): Promise<number> {
  const db = await getDb();
  const cycleCol = CYCLE_COLUMN[mode];
  return db.tx(async (q) => {
    const weeks = await q<{ id: number; cycle: number }>(
      `SELECT id, ${cycleCol} AS cycle FROM weeks WHERE id = $1 FOR UPDATE`,
      [weekId],
    );
    if (weeks.length === 0) throw new Error("존재하지 않는 주차입니다.");

    const existing = await q<{ id: number }>(
      `SELECT id FROM quiz_runs
        WHERE week_id = $1 AND mode = $2 AND kind = 'review' AND finished_at IS NULL
        ORDER BY id DESC LIMIT 1`,
      [weekId, mode],
    );
    if (existing.length > 0) return existing[0].id;

    const wrongIds = new Set(await loadWrongWordIds(q, weekId, mode));
    if (wrongIds.size === 0) throw new Error("복습할 오답이 없습니다.");

    const allWords = await q<WordRow>(
      "SELECT id, word, meaning_raw, meanings FROM words WHERE week_id = $1 ORDER BY no, id",
      [weekId],
    );
    return insertRun(q, {
      weekId,
      cycle: weeks[0].cycle,
      mode,
      kind: "review",
      words: shuffle(allWords.filter((w) => wrongIds.has(w.id))),
      pool: allWords,
    });
  });
}

export interface QuestionView {
  itemId: number;
  index: number; // 1-based
  total: number;
  word: string;
  choices: string[] | null; // 객관식일 때만
}

export interface RunView {
  runId: number;
  mode: Mode;
  kind: RunKind;
  weekId: number;
  startDate: string;
  total: number;
  answered: number;
  finished: boolean;
  /** 아직 풀지 않은 첫 문제. 정답(뜻)은 포함하지 않는다. */
  question: QuestionView | null;
}

export async function getRunView(runId: number): Promise<RunView | null> {
  const db = await getDb();
  const runs = await db.query<{
    id: number;
    mode: Mode;
    kind: RunKind;
    week_id: number;
    start_date: string;
    finished_at: string | null;
  }>(
    `SELECT r.id, r.mode, r.kind, r.week_id, w.start_date::text AS start_date, r.finished_at
       FROM quiz_runs r JOIN weeks w ON w.id = r.week_id WHERE r.id = $1`,
    [runId],
  );
  if (runs.length === 0) return null;
  const run = runs[0];

  const items = await db.query<{
    id: number;
    ord: number;
    choices: string[] | null;
    answered_at: string | null;
    word: string;
  }>(
    `SELECT i.id, i.ord, i.choices, i.answered_at, w.word
       FROM quiz_run_items i JOIN words w ON w.id = i.word_id
      WHERE i.run_id = $1 ORDER BY i.ord`,
    [runId],
  );
  const next = items.find((i) => !i.answered_at);
  return {
    runId: run.id,
    mode: run.mode,
    kind: run.kind,
    weekId: run.week_id,
    startDate: run.start_date,
    total: items.length,
    answered: items.filter((i) => i.answered_at).length,
    finished: run.finished_at !== null,
    question: next
      ? {
          itemId: next.id,
          index: next.ord,
          total: items.length,
          word: next.word,
          choices: next.choices,
        }
      : null,
  };
}

export interface AnswerResult {
  isCorrect: boolean;
  correctMeaning: string;
  finished: boolean;
}

export async function submitAnswer(runId: number, itemId: number, answer: string): Promise<AnswerResult> {
  const db = await getDb();
  return db.tx(async (q) => {
    const rows = await q<{
      id: number;
      mode: Mode;
      choices: string[] | null;
      answered_at: string | null;
      is_correct: boolean | null;
      meaning_raw: string;
      meanings: string[];
    }>(
      `SELECT i.id, r.mode, i.choices, i.answered_at, i.is_correct, w.meaning_raw, w.meanings
         FROM quiz_run_items i
         JOIN quiz_runs r ON r.id = i.run_id
         JOIN words w ON w.id = i.word_id
        WHERE i.id = $1 AND i.run_id = $2
        FOR UPDATE OF i`,
      [itemId, runId],
    );
    if (rows.length === 0) throw new Error("문제를 찾을 수 없습니다.");
    const item = rows[0];

    const remainingBefore = await q<{ n: number }>(
      "SELECT count(*)::int AS n FROM quiz_run_items WHERE run_id = $1 AND answered_at IS NULL",
      [runId],
    );

    if (item.answered_at) {
      // 이미 제출된 문제(더블 클릭, 재전송): 저장된 결과를 그대로 돌려준다.
      return {
        isCorrect: item.is_correct === true,
        correctMeaning: item.meaning_raw,
        finished: remainingBefore[0].n === 0,
      };
    }

    let isCorrect: boolean;
    if (item.mode === "mcq") {
      if (!item.choices?.includes(answer)) throw new Error("보기에 없는 답입니다.");
      isCorrect = answer === item.meaning_raw;
    } else {
      isCorrect = checkShortAnswer(answer, item.meanings);
    }

    await q(
      "UPDATE quiz_run_items SET user_answer = $2, is_correct = $3, answered_at = now() WHERE id = $1",
      [itemId, answer, isCorrect],
    );
    const finished = remainingBefore[0].n - 1 === 0;
    if (finished) {
      await q("UPDATE quiz_runs SET finished_at = now() WHERE id = $1 AND finished_at IS NULL", [runId]);
    }
    return { isCorrect, correctMeaning: item.meaning_raw, finished };
  });
}

export interface ResultView {
  runId: number;
  mode: Mode;
  kind: RunKind;
  weekId: number;
  startDate: string;
  /** 이 주차·모드에서 지금 복습 대상인 오답 수(이 결과가 반영된 뒤 기준) */
  remainingWrong: number;
  total: number;
  correct: number;
  wrong: number;
  wrongItems: { word: string; meaning: string; userAnswer: string | null }[];
}

export async function getResult(runId: number): Promise<ResultView | null> {
  const db = await getDb();
  const runs = await db.query<{
    id: number;
    mode: Mode;
    kind: RunKind;
    week_id: number;
    start_date: string;
    finished_at: string | null;
  }>(
    `SELECT r.id, r.mode, r.kind, r.week_id, w.start_date::text AS start_date, r.finished_at
       FROM quiz_runs r JOIN weeks w ON w.id = r.week_id WHERE r.id = $1`,
    [runId],
  );
  if (runs.length === 0 || runs[0].finished_at === null) return null;
  const items = await db.query<{
    word: string;
    meaning_raw: string;
    user_answer: string | null;
    is_correct: boolean | null;
  }>(
    `SELECT w.word, w.meaning_raw, i.user_answer, i.is_correct
       FROM quiz_run_items i JOIN words w ON w.id = i.word_id
      WHERE i.run_id = $1 ORDER BY i.ord`,
    [runId],
  );
  const wrongItems = items
    .filter((i) => i.is_correct !== true)
    .map((i) => ({ word: i.word, meaning: i.meaning_raw, userAnswer: i.user_answer }));
  return {
    runId,
    mode: runs[0].mode,
    kind: runs[0].kind,
    weekId: runs[0].week_id,
    startDate: runs[0].start_date,
    remainingWrong: (await loadWrongWordIds(db.query, runs[0].week_id, runs[0].mode)).length,
    total: items.length,
    correct: items.length - wrongItems.length,
    wrong: wrongItems.length,
    wrongItems,
  };
}

export class WeekExistsError extends Error {}

/** 단어장을 새 주차로 저장한다. 이미 있는 주차면 WeekExistsError. */
export async function importWeek(startDate: string, rows: ImportRow[]): Promise<{ weekId: number; count: number }> {
  const db = await getDb();
  return db.tx(async (q) => {
    const exists = await q("SELECT 1 FROM weeks WHERE start_date = $1::date", [startDate]);
    if (exists.length > 0) throw new WeekExistsError("이미 등록된 주차입니다.");
    const weeks = await q<{ id: number }>("INSERT INTO weeks (start_date) VALUES ($1::date) RETURNING id", [
      startDate,
    ]);
    const weekId = weeks[0].id;

    const CHUNK = 100;
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      const params: unknown[] = [weekId];
      const values = chunk.map((r, i) => {
        const base = 2 + i * 4;
        params.push(r.no, r.word, r.meaning, JSON.stringify(splitMeanings(r.meaning)));
        return `($1, $${base}, $${base + 1}, $${base + 2}, $${base + 3}::jsonb)`;
      });
      await q(
        `INSERT INTO words (week_id, no, word, meaning_raw, meanings) VALUES ${values.join(", ")}`,
        params,
      );
    }
    return { weekId, count: rows.length };
  });
}
