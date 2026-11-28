import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ResetList } from "@/components/ResetList";
import { listWeeks } from "@/lib/service";
import { weekLabelWithDate } from "@/lib/week";

export const metadata = { title: "주차별 퀴즈 리셋 · 관리자 · 영어 단어 퀴즈" };

async function Weeks() {
  await connection(); // 요청마다 DB를 읽는다
  const weeks = await listWeeks();
  if (weeks.length === 0) {
    return <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-zinc-500 dark:border-zinc-700">등록된 주차가 없습니다.</p>;
  }
  return (
    <ResetList
      weeks={weeks.map((w) => ({
        id: w.id,
        label: weekLabelWithDate(w.startDate),
        total: w.total,
        used: w.used,
        inProgress: w.inProgress.map(({ mode, answered, total }) => ({ mode, answered, total })),
      }))}
    />
  );
}

export default function ResetPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/admin" className="text-sm text-zinc-500 hover:underline">
        ← 관리자 메뉴
      </Link>
      <header>
        <h1 className="text-3xl font-bold tracking-tight">주차별 퀴즈 리셋</h1>
        <p className="mt-1 text-zinc-500">
          리셋하면 그 모드에서 이미 출제된 단어 기록이 비워져 400개를 처음부터 다시 출제합니다. 풀던 퀴즈는 삭제되고, 끝난 퀴즈의 결과는 남습니다.
          객관식과 주관식은 따로 리셋됩니다.
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">불러오는 중…</p>}>
        <Weeks />
      </Suspense>
    </main>
  );
}
