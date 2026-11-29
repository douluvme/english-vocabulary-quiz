import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { DeleteList } from "@/components/DeleteList";
import { listWeeks } from "@/lib/service";
import { weekLabelWithDate } from "@/lib/week";

export const metadata = { title: "단어장 삭제 · 관리자 · 영어 단어 퀴즈" };

async function Weeks() {
  await connection(); // 요청마다 DB를 읽는다
  const weeks = await listWeeks(); // 최신순
  return (
    <DeleteList
      weeks={weeks.map((w) => ({
        id: w.id,
        label: weekLabelWithDate(w.startDate),
        words: w.total,
        runs: w.runCount,
      }))}
    />
  );
}

export default function DeletePage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/admin" className="text-sm text-zinc-500 hover:underline">
        ← 관리자 메뉴
      </Link>
      <header>
        <h1 className="text-3xl font-bold tracking-tight">단어장 삭제</h1>
        <p className="mt-1 text-zinc-500">
          삭제할 단어장을 선택하세요(최신순). 단어와 퀴즈 기록이 함께 삭제되며 되돌릴 수 없습니다.
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">불러오는 중…</p>}>
        <Weeks />
      </Suspense>
    </main>
  );
}
