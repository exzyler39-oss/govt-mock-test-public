import type { ReactNode } from "react";

export default function ChapterWisePyqLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-[#020617] px-4 py-10 text-white sm:px-8 sm:py-14">
      {children}
    </main>
  );
}
