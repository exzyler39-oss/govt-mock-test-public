import ExamCatalog from "@/components/ExamCatalog";

export default function ExamsPage() {
  return (
    <main className="min-h-screen overflow-hidden bg-[#020617] px-4 pb-14 pt-8 text-white sm:px-8 sm:pt-12">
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
            Explore exam groups and choose a focused practice category for your target examination.
          </p>
        </div>
        <ExamCatalog />
      </section>
    </main>
  );
}
