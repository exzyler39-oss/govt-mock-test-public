"use client";

import Link from "@/components/MotionLink";
import { useEffect, useState } from "react";
import {
  BANKING_EXAM_SLUGS,
  EXAMS,
  type ExamSlug,
} from "@/lib/exams";

const accents = [
  "from-emerald-400 to-teal-500",
  "from-cyan-400 to-blue-500",
  "from-violet-400 to-fuchsia-500",
  "from-amber-400 to-orange-500",
  "from-blue-400 to-indigo-500",
  "from-rose-400 to-pink-500",
];

export default function BankingExamDirectory() {
  const [counts, setCounts] = useState<Partial<Record<ExamSlug, number>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;

    async function loadMockCounts() {
      try {
        const responses = await Promise.all(
          BANKING_EXAM_SLUGS.map(async (slug) => {
            const response = await fetch(`/api/tests/${slug}`);
            if (!response.ok) {
              throw new Error(`Unable to load ${EXAMS[slug].name} tests.`);
            }
            const data = await response.json();
            return [slug, Array.isArray(data.tests) ? data.tests.length : 0] as const;
          }),
        );

        if (mounted) {
          setCounts(Object.fromEntries(responses));
        }
      } catch (loadError) {
        console.error("Failed to load Banking mock counts:", loadError);
        if (mounted) {
          setError("Unable to load Banking exam availability.");
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    loadMockCounts();
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <main className="min-h-screen overflow-hidden bg-[#020617] text-white">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-40 top-0 h-[480px] w-[480px] rounded-full bg-emerald-500/10 blur-[140px]" />
        <div className="absolute -right-40 top-1/3 h-[520px] w-[520px] rounded-full bg-cyan-500/10 blur-[150px]" />
      </div>

      <section className="mx-auto max-w-7xl px-5 pb-16 pt-14 sm:px-8 sm:pt-20">
        <p className="text-xs font-black uppercase tracking-[0.22em] text-emerald-300">
          Banking exam command center
        </p>
        <h1 className="mt-4 max-w-3xl text-4xl font-black tracking-tight sm:text-6xl">
          Choose your <span className="text-emerald-300">Banking exam.</span>
        </h1>
        <p className="mt-5 max-w-2xl text-base leading-7 text-slate-400">
          Stage-based mock tests will appear here as verified test papers are
          published. No placeholder tests or unverified exam patterns are shown.
        </p>

        {error && (
          <p role="alert" className="mt-8 rounded-2xl border border-red-400/20 bg-red-500/10 p-4 text-sm text-red-300">
            {error}
          </p>
        )}

        <div className="mt-10 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {BANKING_EXAM_SLUGS.map((slug, index) => {
            const exam = EXAMS[slug];
            const count = counts[slug] ?? 0;

            return (
              <Link
                key={slug}
                href={exam.routePath}
                shared
                className="group relative overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.035] p-6 transition hover:-translate-y-1 hover:border-emerald-300/25 hover:bg-white/[0.055]"
              >
                <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${accents[index]}`} />
                <span className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
                  Banking • Stage-based
                </span>
                <h2 className="mt-4 text-2xl font-black">{exam.name}</h2>
                <p className="mt-3 min-h-12 text-sm leading-6 text-slate-400">
                  {exam.description}
                </p>
                <div className="mt-7 flex items-center justify-between border-t border-white/[0.07] pt-5 text-sm">
                  <span className="text-slate-400">
                    {loading ? "Loading tests…" : `${count} available ${count === 1 ? "mock" : "mocks"}`}
                  </span>
                  <span className="font-bold text-emerald-300 transition group-hover:translate-x-1">
                    Explore →
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </main>
  );
}
