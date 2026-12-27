import Link from "@/components/MotionLink";

const STAT_SHELL_LABELS = [
  { label: "Tests Attempted", footnote: "Completed mock tests" },
  { label: "Average Score", footnote: "Across all attempts" },
  { label: "Average Accuracy", footnote: "Overall performance" },
  { label: "Best Score", footnote: "Your highest score" },
  { label: "Study Time", footnote: "Recorded time for completed tests" },
] as const;

export default function DashboardInstantShell() {
  return (
    <main
      aria-busy="true"
      className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070b14] dark:text-white"
    >
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
        <section className="relative overflow-hidden rounded-[30px] border border-slate-200 bg-white shadow-[0_15px_50px_rgba(15,23,42,0.06)] dark:border-white/[0.07] dark:bg-[#0c1220] dark:shadow-[0_20px_70px_rgba(0,0,0,0.25)]">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-blue-500/10 blur-3xl dark:bg-blue-500/15" />
          <div className="pointer-events-none absolute -bottom-32 left-1/3 h-64 w-64 rounded-full bg-indigo-500/10 blur-3xl dark:bg-indigo-500/10" />

          <div className="relative p-6 sm:p-8 lg:p-10">
            <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-bold text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                  STUDENT DASHBOARD
                </div>

                <h1 className="mt-5 text-3xl font-black tracking-tight text-slate-950 dark:text-white sm:text-4xl lg:text-[46px] lg:leading-[1.08]">
                  Welcome back,{" "}
                  <span className="text-blue-600 dark:text-blue-400">
                    Student
                  </span>
                </h1>

                <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-500 dark:text-slate-400 sm:text-base">
                  Keep pushing. Review your performance, identify weak areas,
                  and improve with every mock test.
                </p>

                <p className="mt-3 min-h-4 max-w-full truncate text-xs font-medium text-slate-400 dark:text-slate-500">
                  {"\u00A0"}
                </p>
              </div>

              <div className="shrink-0">
                <Link
                  href="/exams"
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-6 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 sm:w-auto"
                >
                  Explore Tests
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-8" aria-label="Preparation focus">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
                My Exams
              </p>
              <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white">
                Preparation focus
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Your exam cards and dashboard view use your saved exam
                selections.
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>Dashboard view</span>
              <div className="flex min-h-10 min-w-36 items-center rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-white/10 dark:bg-[#0c1220] dark:text-white">
                All Exams
              </div>
            </div>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1].map((slot) => (
              <div
                key={slot}
                className="min-h-[124px] rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]"
              >
                <div className="h-5 w-36 rounded bg-slate-100 dark:bg-white/[0.06]" />
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
                  <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
                  <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-10" aria-label="Performance Overview">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
              Overall progress
            </p>
            <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white">
              Performance Overview
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              A quick look at your preparation
            </p>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {STAT_SHELL_LABELS.map((stat) => (
              <div
                key={stat.label}
                className="relative min-h-[154px] overflow-hidden rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                      {stat.label}
                    </p>
                    <p className="mt-3 min-h-10 text-4xl font-black tracking-tight text-slate-950 dark:text-white">
                      —
                    </p>
                  </div>
                  <div className="h-12 w-12 rounded-2xl bg-slate-100 dark:bg-white/[0.05]" />
                </div>
                <p className="mt-5 text-xs font-medium text-slate-400 dark:text-slate-500">
                  {stat.footnote}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-10" aria-label="Recent Attempt">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
              Latest activity
            </p>
            <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white">
              Recent Attempt
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Your latest mock test performance
            </p>
          </div>
          <div className="mt-5 min-h-[156px] rounded-[26px] border border-slate-200 bg-white p-6 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]">
            <div className="h-5 w-48 rounded bg-slate-100 dark:bg-white/[0.06]" />
            <div className="mt-4 h-4 w-72 max-w-full rounded bg-slate-100/80 dark:bg-white/[0.04]" />
          </div>
        </section>

        <section className="mt-10 pb-8" aria-label="Attempt History">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
                History
              </p>
              <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white">
                Attempt History
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Review your previous mock test attempts
              </p>
            </div>
            <span className="w-fit rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-500 dark:border-white/[0.07] dark:bg-[#0c1220] dark:text-slate-400">
              —
            </span>
          </div>
          <div className="mt-5 min-h-[156px] rounded-[26px] border border-slate-200 bg-white p-6 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]">
            <div className="h-5 w-52 rounded bg-slate-100 dark:bg-white/[0.06]" />
            <div className="mt-4 h-4 w-80 max-w-full rounded bg-slate-100/80 dark:bg-white/[0.04]" />
          </div>
        </section>
      </div>
    </main>
  );
}
