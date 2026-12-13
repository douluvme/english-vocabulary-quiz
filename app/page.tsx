import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { StartForm } from "@/components/StartForm";
import { listWeeks } from "@/lib/service";
import { weekLabelWithDate } from "@/lib/week";

async function Weeks() {
  await connection(); // 요청마다 DB를 읽는다(빌드 시점에 미리 렌더링하지 않음)
  const weeks = await listWeeks();

  if (weeks.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-zinc-300 p-6 text-center dark:border-zinc-700">
        <p className="mb-4 text-zinc-600 dark:text-zinc-400">아직 등록된 단어장이 없습니다.</p>
        <Link
          href="/admin"
          className="inline-flex h-12 items-center rounded-lg bg-emerald-600 px-5 font-semibold text-white hover:bg-emerald-700"
        >
          관리자 메뉴에서 단어장 추가
        </Link>
      </div>
    );
  }

  return (
    <StartForm
      weeks={weeks.map((w) => ({
        id: w.id,
        label: weekLabelWithDate(w.startDate),
        total: w.total,
        used: w.used,
        inProgress: w.inProgress.map(({ mode, answered, total }) => ({ mode, answered, total })),
        wrong: w.wrong,
        reviewInProgress: w.reviewInProgress.map(({ mode, answered, total }) => ({ mode, answered, total })),
      }))}
    />
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-8 px-4 py-10">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">영어 단어 퀴즈</h1>
        <p className="mt-1 text-zinc-500">주차별 단어장으로 한 번에 40문제씩 풀어요.</p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">불러오는 중…</p>}>
        <Weeks />
      </Suspense>
      <footer className="mt-auto pt-6 text-center text-sm">
        <Link href="/admin" className="text-zinc-500 underline underline-offset-4 hover:text-zinc-800 dark:hover:text-zinc-200">
          관리자 메뉴
        </Link>
      </footer>
    </main>
  );
}
