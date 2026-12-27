import Link from "@/components/MotionLink";

export function ExamsCatalogGridShell({
  count = 6,
  asGridItems = false,
}: {
  count?: number;
  asGridItems?: boolean;
}) {
  const cards = Array.from({ length: count }, (_, index) => (
    <div
      key={index}
      className="home-exam-card flex min-h-[220px] min-w-0 gap-3 overflow-hidden rounded-3xl border border-white/[0.09] bg-gradient-to-br from-[#101d33] via-[#0b1629] to-[#081224] p-5 shadow-[0_16px_44px_rgba(0,0,0,0.2)] sm:p-6"
    >
      <div className="flex min-w-0 w-[62%] flex-col items-start">
        <span className="inline-flex h-5 w-24 rounded-full border border-cyan-200/10 bg-cyan-200/[0.05]" />
        <div className="mt-4 h-7 w-4/5 rounded-lg bg-white/[0.07]" />
        <div className="mt-3 h-4 w-full rounded bg-white/[0.045]" />
        <div className="mt-2 h-4 w-3/4 rounded bg-white/[0.045]" />
        <div className="mt-auto h-4 w-28 rounded bg-cyan-200/10 pt-5" />
      </div>
      <div className="flex min-w-0 w-[38%] items-center justify-center rounded-2xl border border-white/[0.05] bg-white/[0.02]" />
    </div>
  ));

  if (asGridItems) {
    return (
      <>
        {cards}
        <span className="sr-only">Loading exam catalogue…</span>
      </>
    );
  }

  return (
    <div
      aria-label="Loading exam catalogue"
      aria-busy="true"
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      {cards}
      <span className="sr-only">Loading exam catalogue…</span>
    </div>
  );
}

export default function ExamsInstantShell() {
  return (
    <main
      aria-busy="true"
      className="min-h-screen overflow-hidden bg-[#020617] px-4 pb-14 pt-8 text-white sm:px-8 sm:pt-12"
    >
      <section className="mx-auto max-w-7xl">
        <div className="mb-8 max-w-3xl">
          <p className="text-[10px] font-bold tracking-[0.24em] text-cyan-300">
            EXAM COMMAND CENTER
          </p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-6xl">
            Choose Your{" "}
            <span className="bg-gradient-to-r from-cyan-300 via-blue-400 to-violet-400 bg-clip-text text-transparent">
              Battlefield.
            </span>
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-6 text-slate-400 sm:text-base">
            Explore exam groups and choose a focused practice category for your
            target examination.
          </p>
        </div>

        <div>
          <div className="mb-6 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <Link
                href="/"
                className="inline-flex min-h-10 items-center text-sm font-semibold text-cyan-200 transition hover:text-cyan-100"
              >
                ← Home
              </Link>
              <p className="mt-5 text-[10px] font-bold tracking-[0.24em] text-cyan-300">
                EXAM-WISE CATALOGUE
              </p>
              <h2 className="mt-2 text-3xl font-black tracking-tight text-white sm:text-4xl">
                Choose your exam
              </h2>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
                Select an exam group to explore published mock tests,
                previous-year papers and expected tests.
              </p>
            </div>

            <div className="relative w-full max-w-xl shrink-0 lg:w-[min(100%,28rem)]">
              <div className="min-h-12 w-full rounded-2xl border border-white/10 bg-slate-950/60 px-4 py-3 text-sm text-slate-500">
                Search your exam...
              </div>
            </div>
          </div>

          <ExamsCatalogGridShell />
        </div>
      </section>
    </main>
  );
}
