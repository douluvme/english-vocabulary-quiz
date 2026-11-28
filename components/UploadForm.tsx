"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { parseRows, type ParseResult } from "@/lib/excel";
import { isMonday, mostRecentMonday, weekLabelWithDate } from "@/lib/week";

type Status =
  | { kind: "idle" }
  | { kind: "parsed"; fileName: string; result: ParseResult }
  | { kind: "saving" }
  | { kind: "saved"; count: number }
  | { kind: "failed"; message: string };

export function UploadForm() {
  // 기본값(가장 가까운 월요일)은 빌드 시점이 아니라 브라우저에서, 내 로컬 날짜로 계산한다.
  const [startDate, setStartDate] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStartDate((cur) => cur || mostRecentMonday());
  }, []);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const dateOk = isMonday(startDate);

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      setStatus({ kind: "failed", message: ".xlsx 파일만 올릴 수 있습니다. (.xls는 엑셀에서 .xlsx로 다시 저장해 주세요)" });
      return;
    }
    try {
      // 엑셀 라이브러리는 파일을 고른 뒤에만 불러온다.
      const { readSheet } = await import("read-excel-file/browser");
      const data = await readSheet(file);
      setStatus({ kind: "parsed", fileName: file.name, result: parseRows(data) });
    } catch {
      setStatus({ kind: "failed", message: "엑셀 파일을 읽지 못했습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있습니다." });
    }
  }

  async function save() {
    if (status.kind !== "parsed" || status.result.errors.length > 0 || !dateOk) return;
    const rows = status.result.rows;
    setStatus({ kind: "saving" });
    try {
      const res = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startDate, rows }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus({ kind: "failed", message: json.error ?? "저장하지 못했습니다." });
        return;
      }
      setStatus({ kind: "saved", count: json.count });
    } catch {
      setStatus({ kind: "failed", message: "네트워크 오류로 저장하지 못했습니다." });
    }
  }

  if (status.kind === "saved") {
    return (
      <div className="flex flex-col gap-4 rounded-lg border border-emerald-500 bg-emerald-50 p-6 dark:bg-emerald-950">
        <p className="text-lg font-semibold">
          {weekLabelWithDate(startDate)} 단어장에 {status.count}개를 저장했습니다.
        </p>
        <Link
          href="/"
          className="flex h-12 items-center justify-center rounded-lg bg-emerald-600 font-semibold text-white hover:bg-emerald-700"
        >
          퀴즈 풀러 가기
        </Link>
      </div>
    );
  }

  const parsed = status.kind === "parsed" ? status : null;
  const canSave = !!parsed && parsed.result.errors.length === 0 && dateOk;

  return (
    <div className="flex flex-col gap-6">
      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium text-zinc-600 dark:text-zinc-400">시작하는 월요일</span>
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="h-12 rounded-lg border border-zinc-300 bg-white px-3 text-base dark:border-zinc-700 dark:bg-zinc-900"
        />
        <span className={`text-sm ${dateOk ? "text-zinc-500" : "text-rose-600"}`}>
          {dateOk ? `→ ${weekLabelWithDate(startDate)}` : startDate ? "월요일 날짜를 선택해 주세요." : "\u00a0"}
        </span>
      </label>

      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium text-zinc-600 dark:text-zinc-400">엑셀 파일 (번호, 단어, 뜻)</span>
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => onFile(e.target.files?.[0])}
          className="block w-full rounded-lg border border-zinc-300 bg-white p-3 text-base file:mr-4 file:rounded-md file:border-0 file:bg-zinc-900 file:px-4 file:py-2 file:text-white dark:border-zinc-700 dark:bg-zinc-900 dark:file:bg-zinc-100 dark:file:text-zinc-900"
        />
      </label>

      {status.kind === "failed" && (
        <p role="alert" className="rounded-lg border border-rose-500 bg-rose-50 p-4 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
          {status.message}
        </p>
      )}

      {parsed && (
        <section className="flex flex-col gap-4">
          <p className="font-medium">
            {parsed.fileName} · 단어 {parsed.result.rows.length}개
            {parsed.result.rows.length !== 400 && (
              <span className="ml-2 text-sm font-normal text-amber-600">(보통 400개입니다. 맞는지 확인해 주세요)</span>
            )}
          </p>

          {parsed.result.errors.length > 0 && (
            <ul role="alert" className="list-disc rounded-lg border border-rose-500 bg-rose-50 p-4 pl-8 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">
              {parsed.result.errors.slice(0, 10).map((e) => (
                <li key={e}>{e}</li>
              ))}
              {parsed.result.errors.length > 10 && <li>…외 {parsed.result.errors.length - 10}건</li>}
            </ul>
          )}
          {parsed.result.warnings.length > 0 && (
            <ul className="list-disc rounded-lg border border-amber-500 bg-amber-50 p-4 pl-8 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {parsed.result.warnings.slice(0, 5).map((w) => (
                <li key={w}>{w}</li>
              ))}
              {parsed.result.warnings.length > 5 && <li>…외 {parsed.result.warnings.length - 5}건</li>}
            </ul>
          )}

          <div className="overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="bg-zinc-100 text-left dark:bg-zinc-800">
                <tr>
                  <th className="px-3 py-2">번호</th>
                  <th className="px-3 py-2">단어</th>
                  <th className="px-3 py-2">뜻</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {parsed.result.rows.slice(0, 8).map((r) => (
                  <tr key={`${r.no}-${r.word}`}>
                    <td className="px-3 py-2 text-zinc-500">{r.no}</td>
                    <td className="px-3 py-2 font-medium">{r.word}</td>
                    <td className="px-3 py-2">{r.meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {parsed.result.rows.length > 8 && (
              <p className="border-t border-zinc-200 px-3 py-2 text-xs text-zinc-500 dark:border-zinc-800">
                처음 8개만 미리 보여줍니다.
              </p>
            )}
          </div>
        </section>
      )}

      <button
        type="button"
        onClick={save}
        disabled={!canSave || status.kind === "saving"}
        className="h-14 rounded-lg bg-emerald-600 text-lg font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
      >
        {status.kind === "saving" ? "저장 중…" : "저장"}
      </button>
    </div>
  );
}
