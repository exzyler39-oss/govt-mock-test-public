import { Suspense } from "react";
import PlayTogetherWorkspaceClient from "@/components/play-together/PlayTogetherWorkspaceClient";

export const dynamic = "force-dynamic";

export default function PlayTogetherPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#020617] px-4 py-12 text-white">
          <div className="mx-auto max-w-5xl rounded-3xl border border-white/10 bg-white/[0.03] p-10 text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-cyan-300" />
            <p className="mt-3 text-sm text-slate-300">
              Loading Play Together...
            </p>
          </div>
        </main>
      }
    >
      <PlayTogetherWorkspaceClient />
    </Suspense>
  );
}
