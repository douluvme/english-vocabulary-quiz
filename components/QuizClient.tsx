"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { submitAnswerAction } from "@/app/actions";
import type { Mode, QuestionView, RunKind } from "@/lib/service";

interface Feedback {
  isCorrect: boolean;
  correctMeaning: string;
  userAnswer: string;
  finished: boolean;
  next: QuestionView | null;
}

export function QuizClient({
  runId,
  mode,
  kind,
  initial,
}: {
  runId: number;
  mode: Mode;
  kind: RunKind;
  initial: QuestionView;
}) {
  const router = useRouter();
  const [question, setQuestion] = useState(initial);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (feedback) nextRef.current?.focus();
    else inputRef.current?.focus();
  }, [feedback, question]);

  function submit(answer: string) {
    if (pending || feedback) return;
    setError(null);
    startTransition(async () => {
      const res = await submitAnswerAction(runId, question.itemId, answer);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setFeedback({
        isCorrect: res.result.isCorrect,
        correctMeaning: res.result.correctMeaning,
        userAnswer: answer,
        finished: res.result.finished,
        next: res.next,
      });
    });
  }

  function goNext() {
    if (!feedback) return;
    if (feedback.finished || !feedback.next) {
      router.push(`/result/${runId}`);
      return;
    }
    setQuestion(feedback.next);
    setFeedback(null);
    setText("");
  }

  // 객관식: 숫자 키 1~4로 선택
  useEffect(() => {
    if (mode !== "mcq" || feedback || !question.choices) return;
    const choices = question.choices;
    const onKey = (e: KeyboardEvent) => {
      const i = Number(e.key) - 1;
      if (i >= 0 && i < choices.length) submit(choices[i]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, feedback, question]);

  const progress = ((question.index - (feedback ? 0 : 1)) / question.total) * 100;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="mb-2 flex justify-between text-sm text-zinc-500">
          <span>
            {question.index} / {question.total}
          </span>
          <span>
            {mode === "mcq" ? "객관식" : "주관식"}
            {kind === "review" && " · 복습"}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
        </div>
      </div>

      <h1 className="py-6 text-center text-4xl font-bold tracking-tight sm:text-5xl">{question.word}</h1>

      {mode === "mcq" && question.choices ? (
        <ul className="flex flex-col gap-3">
          {question.choices.map((choice, i) => {
            const isCorrectChoice = feedback && choice === feedback.correctMeaning;
            const isWrongPick = feedback && choice === feedback.userAnswer && !feedback.isCorrect;
            return (
              <li key={choice}>
                <button
                  type="button"
                  disabled={pending || !!feedback}
                  onClick={() => submit(choice)}
                  className={`flex min-h-14 w-full items-center gap-3 rounded-lg border px-4 py-3 text-left text-base transition-colors ${
                    isCorrectChoice
                      ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950"
                      : isWrongPick
                        ? "border-rose-500 bg-rose-50 dark:bg-rose-950"
                        : "border-zinc-300 bg-white hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
                  }`}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold dark:bg-zinc-800">
                    {i + 1}
                  </span>
                  <span>{choice}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) submit(text);
          }}
          className="flex flex-col gap-3"
        >
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={pending || !!feedback}
            placeholder="뜻을 입력하세요 (여러 뜻 중 하나, 괄호 안은 생략 가능)"
            autoComplete="off"
            autoCapitalize="off"
            className="h-14 rounded-lg border border-zinc-300 bg-white px-4 text-lg dark:border-zinc-700 dark:bg-zinc-900"
          />
          {!feedback && (
            <button
              type="submit"
              disabled={pending || !text.trim()}
              className="h-14 rounded-lg bg-zinc-900 text-lg font-semibold text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {pending ? "확인 중…" : "제출"}
            </button>
          )}
        </form>
      )}

      {feedback && (
        <div
          role="status"
          className={`rounded-lg border p-4 ${
            feedback.isCorrect
              ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950"
              : "border-rose-500 bg-rose-50 dark:bg-rose-950"
          }`}
        >
          <p className="text-lg font-semibold">{feedback.isCorrect ? "정답입니다!" : "오답입니다"}</p>
          {(!feedback.isCorrect || mode === "short") && (
            <p className="mt-1 text-zinc-700 dark:text-zinc-300">뜻: {feedback.correctMeaning}</p>
          )}
          <button
            ref={nextRef}
            type="button"
            onClick={goNext}
            className="mt-4 h-12 w-full rounded-lg bg-zinc-900 text-base font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            {feedback.finished || !feedback.next ? "결과 보기" : "다음 문제"}
          </button>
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
