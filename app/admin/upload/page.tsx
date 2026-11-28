import Link from "next/link";
import { UploadForm } from "@/components/UploadForm";

export const metadata = { title: "엑셀 업로드 · 관리자 · 영어 단어 퀴즈" };

export default function UploadPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/admin" className="text-sm text-zinc-500 hover:underline">
        ← 관리자 메뉴
      </Link>
      <header>
        <h1 className="text-3xl font-bold tracking-tight">엑셀 업로드</h1>
        <p className="mt-1 text-zinc-500">
          번호, 단어, 뜻 세 컬럼이 있는 엑셀(.xlsx)을 올리면 주차 단어장으로 저장합니다. 이미 등록된 주차는 덮어쓰지 않습니다.
        </p>
      </header>
      <UploadForm />
    </main>
  );
}
