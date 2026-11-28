"use server";

import { getRunView, startQuiz, submitAnswer, type AnswerResult, type Mode, type QuestionView } from "@/lib/service";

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
