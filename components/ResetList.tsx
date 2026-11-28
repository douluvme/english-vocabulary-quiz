"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { resetWeekAction, type ResetTarget } from "@/app/actions";
import type { Mode } from "@/lib/service";

export interface ResetWeek {
  id: number;
  label: string; // "12월 1주 (12/1~)"
  total: number;
  used: Record<Mode, number>;
  inProgress: { mode: Mode; answered: number; total: number }[];
}

const MODE_NAME: Record<Mode, string> = { mcq: "객관식", short: "주관식" };
const TARGET_NAME: Record<ResetTarget, string> = { mcq: "객관식", short: "주관식", all: "객관식과 주관식 모두" };

export function ResetList({ weeks }: { weeks: ResetWeek[] }) {
  const router = useRouter();
  // 실수로 누르는 것을 막기 위해 한 번 더 확인을 받는다.
  const [confirming, setConfirming] = useState<{ weekId: number; target: ResetTarget } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function reset(week: ResetWeek, target: ResetTarget) {
    setMessage(null);
    startTransition(async () => {
      const res = await resetWeekAction(week.id, target);
      setConfirming(null);
      if (res.ok) {
        setMessage({ ok: true, text: `${week.label}의 ${TARGET_NAME[target]} 진행을 리셋했습니다.` });
        router.refresh();
      } else {
        setMessage({ ok: false, text: res.error });
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`rounded-lg border p-3 text-sm ${
            message.ok
              ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950"
              : "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
          }`}
        >
          {message.text}
        </p>
      )}

      <ul className="flex flex-col gap-4">
        {weeks.map((week) => {
          const active = confirming?.weekId === week.id ? confirming.target : null;
          return (
            <li key={week.id} className="rounded-lg border border-zinc-300 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-900">
              <h2 className="text-lg font-semibold">{week.label}</h2>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                {(["mcq", "short"] as const).map((m) => {
                  const running = week.inProgress.find((p) => p.mode === m);
                  return (
                    <div key={m} className="rounded-md bg-zinc-50 p-2 dark:bg-zinc-800">
                      <dt className="text-zinc-500">{MODE_NAME[m]}</dt>
                      <dd className="font-medium">
                        {week.used[m]}/{week.total}
                      </dd>
                      {running && (
                        <dd className="text-xs text-amber-600">
                          풀던 퀴즈 {running.answered}/{running.total}
                        </dd>
                      )}
                    </div>
                  );
                })}
              </dl>

              {active ? (
                <div role="alertdialog" className="mt-4 rounded-lg border border-rose-500 bg-rose-50 p-3 dark:bg-rose-950">
                  <p className="text-sm">
                    <strong>{week.label}</strong>의 <strong>{TARGET_NAME[active]}</strong> 진행을 처음으로 되돌릴까요? 풀던 퀴즈는 삭제됩니다.
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => reset(week, active)}
                      disabled={pending}
                      className="h-11 rounded-lg bg-rose-600 font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                    >
                      {pending ? "리셋 중…" : "리셋"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(null)}
                      disabled={pending}
                      className="h-11 rounded-lg border border-zinc-300 bg-white font-medium dark:border-zinc-700 dark:bg-zinc-900"
                    >
                      취소
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {(["mcq", "short", "all"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setConfirming({ weekId: week.id, target: t })}
                      disabled={pending}
                      className="h-11 rounded-lg border border-zinc-300 bg-white text-sm font-medium hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
                    >
                      {t === "all" ? "모두 리셋" : `${MODE_NAME[t]} 리셋`}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
