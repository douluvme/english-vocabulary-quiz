import { NextResponse } from "next/server";
import { MAX_MEANING_LEN, MAX_WORD_LEN, MAX_WORDS, MIN_WORDS, parseRows } from "@/lib/excel";
import { WeekExistsError, importWeek, setWeekSourceKey } from "@/lib/service";
import { putJson, storageEnabled } from "@/lib/storage";
import { isMonday } from "@/lib/week";

// 단어장 저장 엔드포인트. 업로드 화면이 엑셀을 브라우저에서 읽어 JSON으로 보낸다.
// 클라이언트 검증을 믿지 않고 서버에서 다시 검증한다.
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON 형식이 아닙니다." }, { status: 400 });
  }

  const { startDate, rows } = (body ?? {}) as { startDate?: unknown; rows?: unknown };
  if (typeof startDate !== "string" || !isMonday(startDate)) {
    return NextResponse.json({ error: "시작 날짜는 월요일이어야 합니다." }, { status: 400 });
  }
  if (!Array.isArray(rows) || rows.length < MIN_WORDS || rows.length > MAX_WORDS) {
    return NextResponse.json({ error: `단어는 ${MIN_WORDS}~${MAX_WORDS}개여야 합니다.` }, { status: 400 });
  }

  // [번호, 단어, 뜻] 배열로 되돌려 클라이언트와 같은 파서로 검증한다.
  const matrix: unknown[][] = [];
  for (const r of rows) {
    if (
      typeof r !== "object" ||
      r === null ||
      typeof (r as { word?: unknown }).word !== "string" ||
      typeof (r as { meaning?: unknown }).meaning !== "string"
    ) {
      return NextResponse.json({ error: "단어 형식이 올바르지 않습니다." }, { status: 400 });
    }
    const { no, word, meaning } = r as { no?: unknown; word: string; meaning: string };
    if (word.length > MAX_WORD_LEN || meaning.length > MAX_MEANING_LEN) {
      return NextResponse.json({ error: "단어 또는 뜻이 너무 깁니다." }, { status: 400 });
    }
    matrix.push([typeof no === "number" ? no : "", word, meaning]);
  }
  const parsed = parseRows(matrix);
  if (parsed.errors.length > 0) {
    return NextResponse.json({ error: parsed.errors[0] }, { status: 400 });
  }

  try {
    const { weekId, count } = await importWeek(startDate, parsed.rows);
    // 업로드 원본을 Neon Object Storage에 보관한다. 실패해도 DB 저장은 이미 끝났으므로 가져오기는 성공으로 처리한다.
    let archived = false;
    if (storageEnabled()) {
      try {
        const key = await putJson(`imports/${startDate}.json`, { startDate, rows: parsed.rows });
        await setWeekSourceKey(weekId, key);
        archived = true;
      } catch (e) {
        console.error("source archive failed", e);
      }
    }
    return NextResponse.json({ weekId, count, archived });
  } catch (e) {
    if (e instanceof WeekExistsError) {
      return NextResponse.json({ error: "이미 등록된 주차입니다." }, { status: 409 });
    }
    console.error("import failed", e);
    return NextResponse.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
}
