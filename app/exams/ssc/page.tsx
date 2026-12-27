import Link from "@/components/MotionLink";
import { UiIcon } from "@/components/icons/UiIcons";
import { sscExams } from "./ssc-exams";

export default function SscExamsPage() {
  return (
    <main className="min-h-screen overflow-hidden bg-[#020617] text-white">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute -left-40 top-0 h-[480px] w-[480px] rounded-full bg-blue-600/15 blur-[140px]" />
        <div className="absolute -right-40 top-[30%] h-[520px] w-[520px] rounded-full bg-cyan-500/10 blur-[150px]" />
        <div className="absolute bottom-[-220px] left-[30%] h-[440px] w-[440px] rounded-full bg-indigo-600/10 blur-[140px]" />
      </div>

      <section className="relative border-b border-white/[0.05]">
        <div className="mx-auto max-w-7xl px-5 pb-14 pt-10 sm:px-8 sm:pb-20 sm:pt-14">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-2 text-sm font-medium text-slate-500"
          >
            <Link href="/" className="transition hover:text-white">
              Home
            </Link>
            <span aria-hidden="true">/</span>
            <Link href="/exams" className="transition hover:text-white">
              Exams
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-cyan-300" aria-current="page">
              SSC
            </span>
          </nav>

          <div className="mt-10 max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/[0.07] px-4 py-2 text-xs font-bold uppercase tracking-[0.16em] text-cyan-300">
              <span className="h-2 w-2 rounded-full bg-cyan-300 shadow-[0_0_12px_#67e8f9]" />
              SSC EXAM DIRECTORY
            </div>
            <h1 className="mt-6 text-5xl font-black tracking-[-0.05em] sm:text-7xl">
              Choose your
              <span className="block bg-gradient-to-r from-cyan-300 via-blue-400 to-indigo-400 bg-clip-text text-transparent">
                SSC exam.
              </span>
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-7 text-slate-400 sm:text-lg">
              Explore SSC examinations in one place. Select an exam to open
              its dedicated preparation page.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-12 sm:px-8 sm:py-16">
        <div className="mb-7 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-bold tracking-[0.24em] text-cyan-400">
              STAFF SELECTION COMMISSION
            </p>
            <h2 className="mt-2 text-2xl font-black sm:text-3xl">
              SSC examinations
            </h2>
          </div>
          <p className="text-sm text-slate-500">
            {sscExams.length} exam paths · more can be added anytime
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sscExams.map((exam) => (
            <Link
              href={exam.href}
              key={exam.slug}
              className="group relative flex min-h-52 flex-col overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.025] p-6 transition duration-300 hover:-translate-y-1 hover:border-cyan-400/25 hover:bg-white/[0.05] hover:shadow-2xl hover:shadow-cyan-950/20 active:scale-[0.99] sm:p-7"
            >
              <div className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-blue-500/[0.08] blur-3xl transition group-hover:bg-cyan-400/[0.14]" />
              <div className="relative flex items-start justify-between gap-4">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.045] text-cyan-300 transition duration-300 group-hover:scale-105 group-hover:border-cyan-400/20">
                  <UiIcon name={exam.icon} className="h-6 w-6" />
                </div>
                <span
                  className={`rounded-full border px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] ${
                    exam.hasMockTests
                      ? "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-300"
                      : "border-white/[0.08] bg-white/[0.035] text-slate-400"
                  }`}
                >
                  {exam.hasMockTests ? "Mock tests live" : "Exam overview"}
                </span>
              </div>

              <div className="relative mt-7 flex items-end justify-between gap-4">
                <div>
                  <h3 className="text-xl font-black tracking-tight">
                    {exam.name}
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-slate-400">
                    {exam.description}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className="mb-1 text-xl text-slate-500 transition group-hover:translate-x-1 group-hover:text-cyan-300"
                >
                  →
                </span>
              </div>
            </Link>
          ))}
        </div>

        <Link
          href="/exams"
          className="mt-9 inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-2 text-sm font-semibold text-slate-400 transition hover:border-white/[0.15] hover:text-white"
        >
          <span aria-hidden="true">←</span>
          All exam categories
        </Link>
      </section>
    </main>
  );
}
