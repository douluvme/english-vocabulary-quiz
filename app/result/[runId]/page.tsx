import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ReviewButton } from "@/components/ReviewButton";
import { getResult, getRunView } from "@/lib/service";
import { weekLabelWithDate } from "@/lib/week";

async function Result({ params }: { params: Promise<{ runId: string }> }) {
  await connection();
  const runId = Number((await params).runId);
  if (!Number.isInteger(runId)) notFound();

  const result = await getResult(runId);
  if (!result) {
    // 아직 끝나지 않은 퀴즈라면 이어서 풀게 한다
    if (await getRunView(runId)) redirect(`/quiz/${runId}`);
    notFound();
  }

  return (
    <>
      <header>
        <p className="text-sm text-zinc-500">
          {weekLabelWithDate(result.startDate)} · {result.mode === "mcq" ? "객관식" : "주관식"}
          {result.kind === "review" && " · 복습"}
        </p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">{result.kind === "review" ? "복습 결과" : "결과"}</h1>
      </header>

      <div className="grid grid-cols-2 gap-3 text-center">
        <div className="rounded-lg border border-emerald-500 bg-emerald-50 p-4 dark:bg-emerald-950">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">정답</p>
          <p className="text-4xl font-bold">{result.correct}</p>
        </div>
        <div className="rounded-lg border border-rose-500 bg-rose-50 p-4 dark:bg-rose-950">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">오답</p>
          <p className="text-4xl font-bold">{result.wrong}</p>
        </div>
      </div>

      {result.wrongItems.length > 0 ? (
        <section>
          <h2 className="mb-3 text-lg font-semibold">틀린 단어</h2>
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
            {result.wrongItems.map((w) => (
              <li key={w.word} className="p-4">
                <p className="text-lg font-semibold">{w.word}</p>
                <p className="mt-1 text-zinc-700 dark:text-zinc-300">{w.meaning}</p>
                {result.mode === "short" && w.userAnswer && (
                  <p className="mt-1 text-sm text-rose-600">내 답: {w.userAnswer}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="rounded-lg border border-zinc-200 p-6 text-center text-lg dark:border-zinc-800">
          모두 맞혔어요! 🎉
        </p>
      )}

      {result.remainingWrong > 0 && (
        <ReviewButton
          weekId={result.weekId}
          mode={result.mode}
          label={
            result.kind === "review"
              ? `남은 오답 다시 복습 (${result.remainingWrong}개)`
              : `틀린 단어 복습하기 (${result.remainingWrong}개)`
          }
        />
      )}

      <Link
        href="/"
        className="flex h-14 items-center justify-center rounded-lg bg-emerald-600 text-lg font-semibold text-white hover:bg-emerald-700"
      >
        다음 퀴즈 풀기
      </Link>
    </>
  );
}

export default function ResultPage({ params }: { params: Promise<{ runId: string }> }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-zinc-500">결과를 불러오는 중…</p>}>
        <Result params={params} />
      </Suspense>
    </main>
  );
}
