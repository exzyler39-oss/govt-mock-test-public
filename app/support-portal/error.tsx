"use client";

import Link from "next/link";
import SupportErrorState from "@/components/support-portal/SupportErrorState";

export default function SupportPortalErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="grid min-h-[70vh] place-items-center px-4 py-10">
      <SupportErrorState
        actions={
          <>
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/20 px-4 py-2.5 text-sm font-semibold transition hover:bg-teal-500/30"
            >
              Try again
            </button>
            <Link
              href="/support-portal/login"
              className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-4 py-2.5 text-sm font-semibold transition hover:bg-slate-400/10"
            >
              Support Login
            </Link>
          </>
        }
        detail="An unexpected error occurred while loading this Support Portal page."
        status={500}
        title="Unable to load Support Portal"
      />
    </main>
  );
}
