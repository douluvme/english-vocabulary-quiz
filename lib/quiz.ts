// 퀴즈 핵심 로직. DB나 프레임워크에 의존하지 않는 순수 함수만 둔다.

export type Rng = () => number;

export const QUIZ_SIZE = 40;
export const CHOICE_COUNT = 4;

export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function pickWords<T>(candidates: readonly T[], n: number = QUIZ_SIZE, rng: Rng = Math.random): T[] {
  return shuffle(candidates, rng).slice(0, n);
}

/**
 * 책에 적힌 뜻 문자열을 개별 뜻으로 나눈다.
 * 쉼표·세미콜론으로 나누되 괄호 안의 구분자는 무시한다.
 * 예) "환기하다; (의견을) 표명하다" → ["환기하다", "(의견을) 표명하다"]
 */
export function splitMeanings(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of raw) {
    if (ch === "(" || ch === "（") depth++;
    else if (ch === ")" || ch === "）") depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === "," || ch === ";" || ch === "，" || ch === "；")) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  parts.push(cur);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim().replace(/\s+/g, " ");
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

/** 정답 비교용 정규화: 유니코드 NFC, 앞뒤 공백 제거, 연속 공백을 하나로. */
export function normalizeAnswer(s: string): string {
  return s.normalize("NFC").trim().replace(/\s+/g, " ");
}

// 괄호 한 쌍과 그 안의 내용. 반각 ( )와 전각 （ ） 모두. 안쪽 괄호부터 지우려고 괄호가 없는 내용만 잡는다.
const PAREN_GROUP = /[(（][^()（）]*[)）]/g;

/**
 * 뜻 하나에서 정답으로 인정하는 입력 목록을 만든다.
 * - 정규화한 원문 그대로
 * - 괄호와 그 안의 내용을 모두 뺀 나머지 (괄호는 보충 설명이라 생략해도 된다)
 *   예) "(의견을) 표명하다" → "표명하다", "신중한 (조심스러운)" → "신중한"
 * 괄호를 빼면 아무것도 남지 않는 뜻(예: "(참고)")은 원문만 허용한다. 빈 답은 정답이 될 수 없다.
 */
export function answerVariants(meaning: string): string[] {
  const full = normalizeAnswer(meaning);
  let stripped = full;
  let prev: string;
  do {
    prev = stripped;
    stripped = stripped.replace(PAREN_GROUP, " "); // 중첩 괄호는 안쪽부터 반복해서 지운다
  } while (stripped !== prev);
  stripped = normalizeAnswer(stripped);
  return stripped && stripped !== full ? [full, stripped] : [full];
}

/**
 * 여러 뜻 중 하나라도 일치하면 정답. 부분 일치는 오답.
 * 뜻에 괄호가 있으면 괄호 부분을 뺀 형태도 정답으로 본다(answerVariants).
 */
export function checkShortAnswer(input: string, meanings: readonly string[]): boolean {
  const a = normalizeAnswer(input);
  if (!a) return false;
  return meanings.some((m) => answerVariants(m).includes(a));
}

export interface ChoiceSource {
  id: number;
  meaning_raw: string;
  meanings: string[];
}

/**
 * 객관식 보기 4개를 만든다. 정답은 책에 적힌 뜻 전체(meaning_raw)이고,
 * 오답 3개는 같은 주차의 다른 단어의 meaning_raw에서 무작위로 가져온다.
 * 정답과 뜻이 하나라도 겹치는 보기와, 서로 같은 보기는 피한다.
 * 후보가 모자라면 겹침 조건을 완화해서 채운다.
 */
export function makeChoices(correct: ChoiceSource, pool: readonly ChoiceSource[], rng: Rng = Math.random): string[] {
  const correctNorm = normalizeAnswer(correct.meaning_raw);
  const correctMeanings = new Set(correct.meanings.map(normalizeAnswer));

  const others = shuffle(
    pool.filter((w) => w.id !== correct.id && normalizeAnswer(w.meaning_raw) !== correctNorm),
    rng,
  );

  const picked: string[] = [];
  const used = new Set<string>([correctNorm]);
  const take = (strict: boolean) => {
    for (const w of others) {
      if (picked.length >= CHOICE_COUNT - 1) return;
      const norm = normalizeAnswer(w.meaning_raw);
      if (used.has(norm)) continue;
      if (strict && w.meanings.some((m) => correctMeanings.has(normalizeAnswer(m)))) continue;
      used.add(norm);
      picked.push(w.meaning_raw);
    }
  };
  take(true);
  take(false);

  return shuffle([correct.meaning_raw, ...picked], rng);
}
