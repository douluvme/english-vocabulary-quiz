"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { deleteWeekAction } from "@/app/actions";
import type { DeletedWeek } from "@/lib/service";
import { weekLabelWithDate } from "@/lib/week";

export interface DeleteWeek {
  id: number;
  label: string; // "12월 1주 (12/1~)"
  words: number;
  runs: number;
}

// 모달의 단계: 삭제 확인 → (삭제 중) → 결과 → '확인'을 누르면 닫히고 목록이 갱신된다.
type Stage =
  | { kind: "confirm" }
  | { kind: "pending" }
  | { kind: "result"; ok: true; deleted: DeletedWeek }
  | { kind: "result"; ok: false; error: string };

export function DeleteList({ weeks }: { weeks: DeleteWeek[] }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<DeleteWeek | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "confirm" });
  // 서버에서 목록을 다시 받아오기 전에도 삭제한 주차가 바로 사라지도록 로컬에서 먼저 걸러 낸다.
  const [removedIds, setRemovedIds] = useState<number[]>([]);
  const [, startTransition] = useTransition();

  const visible = weeks.filter((w) => !removedIds.includes(w.id));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (target && !dialog.open) dialog.showModal();
    if (!target && dialog.open) dialog.close();
  }, [target]);

  function select(week: DeleteWeek) {
    setStage({ kind: "confirm" });
    setTarget(week);
  }

  function cancel() {
    setTarget(null);
  }

  function confirmDelete() {
    if (!target || stage.kind !== "confirm") return;
    const week = target;
    setStage({ kind: "pending" });
    startTransition(async () => {
      const res = await deleteWeekAction(week.id);
      if (res.ok) {
        setRemovedIds((ids) => [...ids, week.id]);
        setStage({ kind: "result", ok: true, deleted: res.deleted });
      } else {
        setStage({ kind: "result", ok: false, error: res.error });
      }
    });
  }

  // 결과를 확인하면 모달을 닫고 갱신된 목록을 보여 준다.
  function acknowledge() {
    setTarget(null);
    router.refresh();
  }

  return (
    <>
      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-zinc-500 dark:border-zinc-700">
          등록된 단어장이 없습니다.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="단어장 목록 (최신순)">
          {visible.map((w) => (
            <li key={w.id}>
              <button
                type="button"
                onClick={() => select(w)}
                className="flex w-full items-center justify-between gap-3 rounded-lg border border-zinc-300 bg-white p-4 text-left transition-colors hover:border-rose-400 hover:bg-rose-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-rose-950"
              >
                <span>
                  <span className="block text-lg font-semibold">{w.label}</span>
                  <span className="block text-sm text-zinc-500">
                    단어 {w.words}개 · 퀴즈 기록 {w.runs}개
                  </span>
                </span>
                <span aria-hidden className="text-sm text-zinc-400">
                  삭제 ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby="delete-dialog-title"
        onCancel={(e) => {
          // Esc: 확인 단계에서는 취소, 결과 단계에서는 '확인'과 같다. 삭제 중에는 닫지 않는다.
          e.preventDefault();
          if (stage.kind === "confirm") cancel();
          else if (stage.kind === "result") acknowledge();
        }}
        onClick={(e) => {
          // 바깥(배경) 클릭은 확인 단계에서만 취소로 본다.
          if (e.target === dialogRef.current && stage.kind === "confirm") cancel();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border border-zinc-300 bg-white p-0 text-inherit backdrop:bg-black/50 dark:border-zinc-700 dark:bg-zinc-900"
      >
        {target && (
          <div className="flex flex-col gap-4 p-5">
            {stage.kind !== "result" ? (
              <>
                <h2 id="delete-dialog-title" className="text-lg font-semibold">
                  단어장을 삭제할까요?
                </h2>
                <p>
                  <strong>{target.label}</strong> 단어장을 삭제합니다.
                </p>
                <p className="rounded-md bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                  단어 {target.words}개와 퀴즈 기록 {target.runs}개가 함께 삭제되며 <strong>되돌릴 수 없습니다.</strong> 같은 주차를 다시 쓰려면
                  엑셀을 다시 올려야 합니다.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={confirmDelete}
                    disabled={stage.kind === "pending"}
                    className="h-12 rounded-lg bg-rose-600 font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                  >
                    {stage.kind === "pending" ? "삭제 중…" : "삭제"}
                  </button>
                  <button
                    type="button"
                    onClick={cancel}
                    disabled={stage.kind === "pending"}
                    className="h-12 rounded-lg border border-zinc-300 bg-white font-medium disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    취소
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2 id="delete-dialog-title" className="text-lg font-semibold">
                  {stage.ok ? "삭제했습니다" : "삭제하지 못했습니다"}
                </h2>
                {stage.ok ? (
                  <p role="status">
                    <strong>{weekLabelWithDate(stage.deleted.startDate)}</strong> 단어장을 삭제했습니다. 단어{" "}
                    {stage.deleted.words}개와 퀴즈 기록 {stage.deleted.runs}개가 함께 삭제되었습니다.
                  </p>
                ) : (
                  <p role="alert" className="text-rose-700 dark:text-rose-300">
                    {stage.error}
                  </p>
                )}
                <button
                  type="button"
                  autoFocus
                  onClick={acknowledge}
                  className="h-12 rounded-lg bg-zinc-900 font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900"
                >
                  확인
                </button>
              </>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
