"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { startQuizAction } from "@/app/actions";
import { ReviewButton } from "@/components/ReviewButton";
import type { Mode } from "@/lib/service";

export interface WeekOption {
  id: number;
  label: string; // "12월 1주 (12/1~)"
  total: number;
  /** 모드별로 현재 사이클에서 이미 출제된 단어 수 (객관식·주관식은 별개의 풀) */
  used: Record<Mode, number>;
  inProgress: { mode: Mode; answered: number; total: number }[];
  /** 모드별 복습 대상(가장 최근 답이 오답인 단어) 수 */
  wrong: Record<Mode, number>;
  /** 풀던 복습 퀴즈 */
  reviewInProgress: { mode: Mode; answered: number; total: number }[];
}

const MODE_NAME: Record<Mode, string> = { mcq: "객관식", short: "주관식" };

export function StartForm({ weeks }: { weeks: WeekOption[] }) {
  const router = useRouter();
  const [weekId, setWeekId] = useState(weeks[0]?.id ?? 0);
  const [mode, setMode] = useState<Mode>("mcq");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const week = weeks.find((w) => w.id === weekId);
  const resuming = week?.inProgress.find((p) => p.mode === mode);
  const reviewing = week?.reviewInProgress.find((p) => p.mode === mode);
  const wrongCount = week?.wrong[mode] ?? 0;

  function start() {
    setError(null);
    startTransition(async () => {
      const res = await startQuizAction(weekId, mode);
      if (res.ok) router.push(`/quiz/${res.runId}`);
      else setError(res.error);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium text-zinc-600 dark:text-zinc-400">단어장</span>
        <select
          value={weekId}
          onChange={(e) => setWeekId(Number(e.target.value))}
          className="h-12 rounded-lg border border-zinc-300 bg-white px-3 text-base dark:border-zinc-700 dark:bg-zinc-900"
        >
          {weeks.map((w) => (
            <option key={w.id} value={w.id}>
              {w.label}
            </option>
          ))}
        </select>
        {week && (
          <span className="text-sm text-zinc-500">
            {MODE_NAME[mode]} 출제 진행 {week.used[mode]}/{week.total}
            {week.used[mode] >= week.total && " · 다음 퀴즈부터 처음으로 돌아갑니다"}
          </span>
        )}
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium text-zinc-600 dark:text-zinc-400">방식</legend>
        <div className="grid grid-cols-2 gap-3">
          {(["mcq", "short"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={`h-14 rounded-lg border text-base font-medium transition-colors ${
                mode === m
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                  : "border-zinc-300 bg-white hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
              }`}
            >
              {MODE_NAME[m]}
            </button>
          ))}
        </div>
      </fieldset>

      <button
        type="button"
        onClick={start}
        disabled={pending || !week}
        className="h-14 rounded-lg bg-emerald-600 text-lg font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
      >
        {pending ? "준비 중…" : resuming ? `이어서 풀기 (${resuming.answered}/${resuming.total})` : "퀴즈 시작"}
      </button>
      {week && (
        <div className="-mt-2 flex flex-col gap-2">
          <ReviewButton
            weekId={week.id}
            mode={mode}
            disabled={!reviewing && wrongCount === 0}
            label={
              reviewing
                ? `복습 이어서 풀기 (${reviewing.answered}/${reviewing.total})`
                : `틀린 단어 복습 (${wrongCount}개)`
            }
          />
          {!reviewing && wrongCount === 0 && (
            <p className="text-center text-sm text-zinc-500">{MODE_NAME[mode]}에서 복습할 오답이 없어요.</p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}
