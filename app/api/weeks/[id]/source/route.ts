import { NextResponse } from "next/server";
import { getWeekSourceKey } from "@/lib/service";
import { getJson, storageEnabled } from "@/lib/storage";

// 주차별로 보관해 둔 업로드 원본(JSON)을 Object Storage에서 읽어 돌려준다.
export async function GET(_req: Request, ctx: RouteContext<"/api/weeks/[id]/source">) {
  const { id } = await ctx.params;
  const weekId = Number(id);
  if (!Number.isInteger(weekId) || weekId <= 0) {
    return NextResponse.json({ error: "잘못된 주차입니다." }, { status: 400 });
  }
  if (!storageEnabled()) {
    return NextResponse.json({ error: "저장소가 설정되지 않았습니다." }, { status: 503 });
  }
  try {
    const key = await getWeekSourceKey(weekId);
    if (!key) return NextResponse.json({ error: "보관된 원본이 없습니다." }, { status: 404 });
    const data = await getJson(key);
    if (!data) return NextResponse.json({ error: "보관된 원본이 없습니다." }, { status: 404 });
    return NextResponse.json(data);
  } catch (e) {
    console.error("source read failed", e);
    return NextResponse.json({ error: "원본을 읽지 못했습니다." }, { status: 500 });
  }
}
