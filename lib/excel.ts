import { splitMeanings } from "./quiz";

// 엑셀에서 읽은 2차원 배열을 단어 행으로 변환·검증한다. (브라우저/서버 공용, 순수 함수)
// 엑셀 컬럼: 번호, 단어, 뜻

export interface ImportRow {
  no: number;
  word: string;
  meaning: string;
}

export interface ParseResult {
  rows: ImportRow[];
  /** 사용자에게 보여줄 문제점. 비어 있지 않으면 저장 전에 확인이 필요하다. */
  errors: string[];
  /** 건너뛴 경고(저장은 가능). */
  warnings: string[];
}

export const MIN_WORDS = 4; // 객관식 보기 4개를 만들려면 최소 4개 단어가 필요
export const MAX_WORDS = 2000;
export const MAX_WORD_LEN = 100;
export const MAX_MEANING_LEN = 300;

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).normalize("NFC").trim();
}

function looksLikeHeader(row: unknown[]): boolean {
  const first = cellText(row[0]);
  const second = cellText(row[1]);
  if (/^(번호|no\.?|#)$/i.test(first) || /^(단어|word)$/i.test(second)) return true;
  // 첫 칸이 숫자가 아니면서 둘째 칸이 비어 있지 않은 첫 행은 제목 행으로 본다.
  return first !== "" && !Number.isFinite(Number(first));
}

export function parseRows(data: readonly (readonly unknown[])[]): ParseResult {
  const rows: ImportRow[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const seenWords = new Map<string, number>();

  data.forEach((raw, index) => {
    const excelRow = index + 1;
    const row = Array.from(raw);
    if (row.every((c) => cellText(c) === "")) return; // 빈 행
    if (index === 0 && looksLikeHeader(row)) return; // 제목 행

    const noText = cellText(row[0]);
    const word = cellText(row[1]);
    const meaning = cellText(row[2]);

    if (!word || !meaning) {
      errors.push(`${excelRow}행: ${!word ? "단어가" : "뜻이"} 비어 있습니다.`);
      return;
    }
    if (word.length > MAX_WORD_LEN || meaning.length > MAX_MEANING_LEN) {
      errors.push(`${excelRow}행: 단어 또는 뜻이 너무 깁니다.`);
      return;
    }

    if (splitMeanings(meaning).length === 0) {
      errors.push(`${excelRow}행: 뜻에서 유효한 항목을 찾지 못했습니다.`);
      return;
    }

    let no = Number(noText);
    if (!noText || !Number.isFinite(no)) {
      no = rows.length + 1;
      warnings.push(`${excelRow}행: 번호가 숫자가 아니어서 ${no}번으로 처리했습니다.`);
    }

    const key = word.toLowerCase();
    if (seenWords.has(key)) {
      warnings.push(`${excelRow}행: "${word}"가 ${seenWords.get(key)}행과 중복됩니다.`);
    } else {
      seenWords.set(key, excelRow);
    }

    rows.push({ no: Math.trunc(no), word, meaning });
  });

  if (rows.length < MIN_WORDS && errors.length === 0) {
    errors.push(`단어가 ${rows.length}개뿐입니다. 최소 ${MIN_WORDS}개가 필요합니다.`);
  }
  if (rows.length > MAX_WORDS) {
    errors.push(`단어가 너무 많습니다(${rows.length}개, 최대 ${MAX_WORDS}개).`);
  }
  return { rows, errors, warnings };
}
