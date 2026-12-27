import Link from "@/components/MotionLink";
import { notFound } from "next/navigation";
import ExamMockListing from "@/components/ExamMockListing";
import { UiIcon } from "@/components/icons/UiIcons";
import { sscExams } from "../ssc-exams";

const detailExams = sscExams.filter((exam) =>
  exam.href.startsWith("/exams/ssc/"),
);

export function generateStaticParams() {
  return [
    ...new Set(
      [
        ...detailExams.flatMap((item) => [
          item.slug,
          item.href.split("/").at(-1)!,
        ]),
        "ssc-cgl-pre",
      ],
    ),
  ].map((exam) => ({ exam }));
}

export default async function SscExamPage(
  props: { params: Promise<{ exam: string }> },
) {
  const { exam: slug } = await props.params;
  const exam = detailExams.find(
    (item) =>
      item.slug === slug || item.href.split("/").at(-1) === slug,
  ) ??
    (slug === "ssc-cgl-pre"
      ? {
          slug: "ssc-cgl-pre",
          name: "SSC CGL Prelims (Tier 1)",
          description:
            "Explore the SSC CGL Prelims (Tier 1) mock tests, PYQs, and topic-wise practice.",
          icon: "bar-chart" as const,
          href: "/exams/ssc-cgl",
          hasMockTests: true,
          mockExamSlug: "ssc-cgl" as const,
        }
      : undefined);

  if (!exam) {
    notFound();
  }

  if (exam.mockExamSlug) {
    return <ExamMockListing examSlug={exam.mockExamSlug} />;
  }

  return (
    <main className="relative flex min-h-[calc(100svh-76px)] items-center justify-center overflow-hidden bg-[#020617] px-5 py-16 text-white">
        <div className="pointer-events-none absolute -left-32 top-0 h-96 w-96 rounded-full bg-blue-600/15 blur-[140px]" />
        <div className="pointer-events-none absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-cyan-500/10 blur-[140px]" />

        <section className="relative w-full max-w-3xl rounded-[32px] border border-white/[0.08] bg-white/[0.03] p-7 shadow-2xl shadow-blue-950/20 backdrop-blur-xl sm:p-12">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-500"
          >
            <Link href="/" className="transition hover:text-white">
              Home
            </Link>
            <span aria-hidden="true">/</span>
            <Link href="/exams" className="transition hover:text-white">
              Exams
            </Link>
            <span aria-hidden="true">/</span>
            <Link href="/exams/ssc" className="transition hover:text-white">
              SSC
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-cyan-300" aria-current="page">
              {exam.name}
            </span>
          </nav>

          <div className="mt-12 flex h-16 w-16 items-center justify-center rounded-2xl border border-cyan-400/15 bg-cyan-400/[0.07] text-cyan-300">
            <UiIcon name={exam.icon} className="h-7 w-7" />
          </div>
          <p className="mt-8 text-xs font-bold tracking-[0.2em] text-cyan-300">
            SSC EXAM OVERVIEW
          </p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-6xl">
            {exam.name}
          </h1>
          <p className="mt-5 max-w-xl text-base leading-7 text-slate-400">
            {exam.description}
          </p>

          <div className="mt-9 rounded-2xl border border-white/[0.07] bg-black/20 p-5 sm:p-6">
            <h2 className="font-bold text-white">Preparation resources</h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              Dedicated mock tests for this exam are not available yet. This
              page is reserved for exam-specific preparation resources.
            </p>
          </div>

          <Link
            href="/exams/ssc"
            className="mt-8 inline-flex min-h-12 items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-blue-950/30 transition hover:-translate-y-0.5 hover:from-blue-500 hover:to-cyan-400"
          >
            <span aria-hidden="true">←</span>
            Back to SSC exams
          </Link>
        </section>
      </main>
  );
}
