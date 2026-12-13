"use server";

import { revalidatePath } from "next/cache";
import {
  MODES,
  deleteWeek,
  getRunView,
  resetWeek,
  startQuiz,
  startReview,
  submitAnswer,
  type AnswerResult,
  type DeletedWeek,
  type Mode,
  type QuestionView,
} from "@/lib/service";

export type StartResult = { ok: true; runId: number } | { ok: false; error: string };

export async function startQuizAction(weekId: number, mode: Mode): Promise<StartResult> {
  if (!Number.isInteger(weekId) || (mode !== "mcq" && mode !== "short")) {
    return { ok: false, error: "잘못된 요청입니다." };
  }
  try {
    return { ok: true, runId: await startQuiz(weekId, mode) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "퀴즈를 시작하지 못했습니다." };
  }
}

/** 틀린 단어 복습을 시작한다(오답이 없으면 오류 메시지를 돌려준다). */
export async function startReviewAction(weekId: number, mode: Mode): Promise<StartResult> {
  if (!Number.isInteger(weekId) || (mode !== "mcq" && mode !== "short")) {
    return { ok: false, error: "잘못된 요청입니다." };
  }
  try {
    return { ok: true, runId: await startReview(weekId, mode) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "복습을 시작하지 못했습니다." };
  }
}

export type ResetTarget = Mode | "all";
export type ResetResult = { ok: true } | { ok: false; error: string };

/** 관리자 메뉴: 주차의 퀴즈 진행을 처음으로 되돌린다(모드별 또는 둘 다). */
export async function resetWeekAction(weekId: number, target: ResetTarget): Promise<ResetResult> {
  if (!Number.isInteger(weekId) || (target !== "mcq" && target !== "short" && target !== "all")) {
    return { ok: false, error: "잘못된 요청입니다." };
  }
  try {
    await resetWeek(weekId, target === "all" ? MODES : [target]);
    revalidatePath("/");
    revalidatePath("/admin/reset");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "리셋하지 못했습니다." };
  }
}

export type DeleteResult = { ok: true; deleted: DeletedWeek } | { ok: false; error: string };

/** 관리자 메뉴: 주차의 단어장(단어와 퀴즈 기록 포함)을 삭제한다. 되돌릴 수 없다. */
export async function deleteWeekAction(weekId: number): Promise<DeleteResult> {
  if (!Number.isInteger(weekId)) return { ok: false, error: "잘못된 요청입니다." };
  try {
    const deleted = await deleteWeek(weekId);
    revalidatePath("/");
    revalidatePath("/admin/reset");
    revalidatePath("/admin/delete");
    return { ok: true, deleted };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "삭제하지 못했습니다." };
  }
}

export type SubmitResult =
  | { ok: true; result: AnswerResult; next: QuestionView | null }
  | { ok: false; error: string };

export async function submitAnswerAction(runId: number, itemId: number, answer: string): Promise<SubmitResult> {
  if (!Number.isInteger(runId) || !Number.isInteger(itemId) || typeof answer !== "string" || answer.length > 500) {
    return { ok: false, error: "잘못된 요청입니다." };
  }
  try {
    const result = await submitAnswer(runId, itemId, answer);
    const view = await getRunView(runId);
    return { ok: true, result, next: view?.question ?? null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "답을 제출하지 못했습니다." };
  }
}
