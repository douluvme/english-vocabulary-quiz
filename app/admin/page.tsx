import Link from "next/link";

export const metadata = { title: "관리자 메뉴 · 영어 단어 퀴즈" };

const MENUS = [
  {
    href: "/admin/upload",
    title: "엑셀 업로드",
    description: "번호, 단어, 뜻 엑셀(.xlsx)로 새 주차 단어장을 등록합니다.",
  },
  {
    href: "/admin/reset",
    title: "주차별 퀴즈 리셋",
    description: "주차를 골라 객관식·주관식 진행을 처음으로 되돌립니다.",
  },
  {
    href: "/admin/delete",
    title: "단어장 삭제",
    description: "등록된 주차 단어장을 퀴즈 기록과 함께 삭제합니다.",
  },
] as const;

export default function AdminPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/" className="text-sm text-zinc-500 hover:underline">
        ← 처음으로
      </Link>
      <header>
        <h1 className="text-3xl font-bold tracking-tight">관리자 메뉴</h1>
      </header>
      <ul className="flex flex-col gap-3">
        {MENUS.map((m) => (
          <li key={m.href}>
            <Link
              href={m.href}
              className="block rounded-lg border border-zinc-300 bg-white p-4 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
            >
              <span className="text-lg font-semibold">{m.title}</span>
              <span className="mt-1 block text-sm text-zinc-500">{m.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
