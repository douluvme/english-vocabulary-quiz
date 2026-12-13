import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { QuizClient } from "@/components/QuizClient";
import { getRunView } from "@/lib/service";

async function Quiz({ params }: { params: Promise<{ runId: string }> }) {
  await connection();
  const runId = Number((await params).runId);
  if (!Number.isInteger(runId)) notFound();

  const view = await getRunView(runId);
  if (!view) notFound();
  if (view.finished || !view.question) redirect(`/result/${runId}`);

  // key로 run이 바뀌면 상태를 초기화한다
  return <QuizClient key={runId} runId={runId} mode={view.mode} kind={view.kind} initial={view.question} />;
}

export default function QuizPage({ params }: { params: Promise<{ runId: string }> }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/" className="text-sm text-zinc-500 hover:underline">
        ← 처음으로
      </Link>
      <Suspense fallback={<p className="text-zinc-500">문제를 불러오는 중…</p>}>
        <Quiz params={params} />
      </Suspense>
    </main>
  );
}
