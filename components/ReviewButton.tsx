"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { startReviewAction } from "@/app/actions";
import type { Mode } from "@/lib/service";

/** 그 주차·모드의 틀린 단어 복습을 시작(또는 이어서 풀기)하고 퀴즈 화면으로 이동한다. 홈과 결과 화면에서 같이 쓴다. */
export function ReviewButton({
  weekId,
  mode,
  label,
  disabled = false,
}: {
  weekId: number;
  mode: Mode;
  label: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function start() {
    setError(null);
    startTransition(async () => {
      const res = await startReviewAction(weekId, mode);
      if (res.ok) router.push(`/quiz/${res.runId}`);
      else setError(res.error);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={start}
        disabled={disabled || pending}
        className="h-14 w-full rounded-lg border border-amber-500 bg-amber-50 text-lg font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:border-zinc-300 disabled:bg-transparent disabled:text-zinc-400 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900 dark:disabled:border-zinc-700 dark:disabled:bg-transparent dark:disabled:text-zinc-500"
      >
        {pending ? "준비 중…" : label}
      </button>
      {error && (
        <p role="alert" className="text-sm text-rose-600">
          {error}
        </p>
      )}
    </>
  );
}
