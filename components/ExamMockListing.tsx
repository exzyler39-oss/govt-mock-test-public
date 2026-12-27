"use client";

import Link from "@/components/MotionLink";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { motion } from "framer-motion";
import { UiIcon, type UiIconName } from "@/components/icons/UiIcons";
import TestDifficultyBadge from "@/components/TestDifficultyBadge";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";
import {
  BANKING_EXAM_SLUGS,
  DEFENCE_EXAM_SLUGS,
  getExamConfiguration,
  getMockTestNumber,
  getMockIdFromTestSlug,
  getTestRouteIdentifier,
  isTeachingExam,
  RAILWAY_EXAM_SLUGS,
  type TestSectionConfig,
  type ExamSlug,
} from "@/lib/exams";
import { formatMarks, type TestDifficulty } from "@/lib/mock-tests";
import { getMockTestLayoutId, spatialSpring } from "@/lib/spatial-motion";

type Test = {
  id: number;
  title: string;
  slug: string;
  display_order: number;
  access_type: "free" | "premium";
  difficulty_level: TestDifficulty;
  total_questions: number | null;
  duration_seconds: number | null;
  total_marks: number | null;
  score_per_correct: number | null;
  negative_marks: number | null;
  timing_mode: "overall" | "sectional";
  is_skill_test: boolean;
  is_descriptive_test: boolean;
  section_order_sequential: boolean;
  allow_section_navigation: boolean;
  sections: TestSectionConfig[];
  section_count: number | null;
  stage: string | null;
  variant_name: string | null;
  paper: string | null;
  session: string | null;
};

export default function ExamMockListing({
  examSlug,
}: {
  examSlug: ExamSlug;
}) {
  const exam = getExamConfiguration(examSlug);
  const [tests, setTests] = useState<Test[]>([]);
  const [invalidTestCount, setInvalidTestCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const heroCardRef = useRef<HTMLDivElement>(null);
  const blueDotRef = useRef<HTMLDivElement>(null);
  const violetDotRef = useRef<HTMLDivElement>(null);
  const mousePosition = useRef({ x: 0, y: 0 });
  const animationFrame = useRef<number | null>(null);

  function handleMouse(event: MouseEvent<HTMLElement>) {
    if (
      !window.matchMedia("(hover: hover) and (pointer: fine)").matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    mousePosition.current = {
      x: (event.clientX - rect.left) / rect.width - 0.5,
      y: (event.clientY - rect.top) / rect.height - 0.5,
    };
    if (animationFrame.current !== null) return;
    animationFrame.current = window.requestAnimationFrame(() => {
      animationFrame.current = null;
      const { x, y } = mousePosition.current;
      const heroCard = heroCardRef.current;
      if (heroCard) {
        heroCard.style.willChange = "transform";
        heroCard.style.transform = `perspective(1200px) rotateX(${y * -5}deg) rotateY(${x * 7}deg) translate3d(${x * 5}px, ${y * 5}px, 0)`;
      }
      const blueDot = blueDotRef.current;
      if (blueDot) {
        blueDot.style.willChange = "transform";
        blueDot.style.transform = `translate3d(${x * 18}px, ${y * 14}px, 70px)`;
      }
      const violetDot = violetDotRef.current;
      if (violetDot) {
        violetDot.style.willChange = "transform";
        violetDot.style.transform = `translate3d(${x * -14}px, ${y * -10}px, 60px)`;
      }
    });
  }

  function resetMouse() {
    if (animationFrame.current !== null) {
      window.cancelAnimationFrame(animationFrame.current);
      animationFrame.current = null;
    }
    mousePosition.current = { x: 0, y: 0 };
    for (const element of [
      heroCardRef.current,
      blueDotRef.current,
      violetDotRef.current,
    ]) {
      element?.style.removeProperty("transform");
      element?.style.removeProperty("will-change");
    }
  }

  useEffect(() => {
    return () => {
      if (animationFrame.current !== null) {
        window.cancelAnimationFrame(animationFrame.current);
      }
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchTests() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/tests/${examSlug}`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("Failed to fetch tests");
        }

        const data = await response.json();
        if (controller.signal.aborted) return;
        setInvalidTestCount(
          Array.isArray(data.invalidTests) ? data.invalidTests.length : 0,
        );
        setTests(
          (data.tests ?? []).filter(
            (test: Test) =>
              getMockIdFromTestSlug(test.slug, examSlug) !== null,
          ),
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("Failed to load tests:", err);
        setError("Unable to load mock tests.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void fetchTests();
    return () => controller.abort();
  }, [examSlug]);

  const isBankingExam = BANKING_EXAM_SLUGS.includes(
    examSlug as (typeof BANKING_EXAM_SLUGS)[number],
  );
  const isDefenceExam = DEFENCE_EXAM_SLUGS.includes(
    examSlug as (typeof DEFENCE_EXAM_SLUGS)[number],
  );
  const isRailwayExam = RAILWAY_EXAM_SLUGS.includes(
    examSlug as (typeof RAILWAY_EXAM_SLUGS)[number],
  );
  const teachingExam = isTeachingExam(examSlug);
  const categoryPath = isBankingExam
    ? "/exams/banking"
    : teachingExam
      ? "/exams/catalog/teaching-exams"
      : isDefenceExam
        ? "/exams/catalog/defence-exams"
        : isRailwayExam
          ? "/exams/catalog/railway"
          : "/exams/ssc";
  const categoryName = isBankingExam
    ? "Banking"
    : teachingExam
      ? "Teaching"
      : isDefenceExam
        ? "Defence"
        : isRailwayExam
          ? "Railway"
          : "SSC";

  return (
    <main className="min-h-screen overflow-hidden bg-[#020617] text-white">
      {/* ================= BACKGROUND ================= */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute -left-40 -top-40 h-[500px] w-[500px] rounded-full bg-blue-600/[0.12] blur-[120px]" />
        <div className="absolute right-[-180px] top-[15%] h-[550px] w-[550px] rounded-full bg-indigo-600/[0.10] blur-[130px]" />
        <div className="absolute bottom-[-200px] left-[30%] h-[500px] w-[500px] rounded-full bg-violet-600/[0.08] blur-[130px]" />

        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_0%,#020617_75%)]" />
      </div>

      {/* ================= HERO ================= */}
      <section
        onMouseMove={handleMouse}
        onMouseLeave={resetMouse}
        className="relative"
      >
        <div className="mx-auto max-w-7xl px-5 pb-14 pt-10 sm:px-6 sm:pb-20 sm:pt-14">
          <Link
            href={categoryPath}
            className="group inline-flex items-center gap-2 text-sm font-semibold text-blue-400 transition hover:text-blue-300"
          >
            <span className="transition-transform duration-200 group-hover:-translate-x-1">
              ←
            </span>
            Back to {categoryName} Exams
          </Link>

          <div
            className={`mt-9 grid items-center gap-12 ${
              "showPracticePreview" in exam &&
              exam.showPracticePreview === false
                ? ""
                : "lg:grid-cols-[1fr_360px]"
            }`}
          >
            {/* HERO CONTENT */}
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-blue-400/20 bg-blue-500/[0.08] px-4 py-2 text-xs font-bold uppercase tracking-[0.16em] text-blue-300 shadow-lg shadow-blue-500/5">
                <span className="h-2 w-2 animate-pulse rounded-full bg-blue-400 shadow-lg shadow-blue-400/70" />
                {exam.overviewTitle}
              </div>

              <h1 className="mt-6 max-w-4xl text-5xl font-black tracking-[-0.04em] sm:text-6xl lg:text-7xl">
                {exam.name}
                <span className="block bg-gradient-to-r from-blue-400 via-indigo-400 to-violet-400 bg-clip-text text-transparent">
                  Mock Tests.
                </span>
              </h1>

              <p className="mt-6 max-w-2xl text-base leading-7 text-slate-400 sm:text-lg">
                {isBankingExam
                  ? `${exam.description} Each published mock displays its own verified stage, timing and marking rules.`
                  : `Practice ${exam.overviewTitle} mock tests in an exam-style environment and build the confidence you need for the real exam.`}
              </p>

              {/* STATS */}
              {!(
                "showOverviewStats" in exam &&
                exam.showOverviewStats === false
              ) && (
                <div className="mt-8 grid max-w-2xl grid-cols-3 gap-3">
                <div className="group rounded-2xl border border-white/[0.07] bg-white/[0.035] p-4 backdrop-blur-xl transition duration-300 hover:-translate-y-1 hover:border-blue-400/20 hover:bg-blue-500/[0.06]">
                  <div className="text-2xl font-black">
                    {exam.totalQuestions}
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-500">
                    Questions
                  </div>
                </div>

                <div className="group rounded-2xl border border-white/[0.07] bg-white/[0.035] p-4 backdrop-blur-xl transition duration-300 hover:-translate-y-1 hover:border-indigo-400/20 hover:bg-indigo-500/[0.06]">
                  <div className="text-2xl font-black">
                    {exam.durationSeconds / 60}
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-500">
                    Minutes
                  </div>
                </div>

                <div className="group rounded-2xl border border-white/[0.07] bg-white/[0.035] p-4 backdrop-blur-xl transition duration-300 hover:-translate-y-1 hover:border-violet-400/20 hover:bg-violet-500/[0.06]">
                  <div className="text-2xl font-black">
                    {exam.sectionCount}
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-500">
                    Sections
                  </div>
                </div>
                </div>
              )}
            </div>

            {/* HERO 3D CARD */}
            {!(
              "showPracticePreview" in exam &&
              exam.showPracticePreview === false
            ) && (
              <div
                ref={heroCardRef}
                className="hidden lg:block"
                style={{ transformStyle: "preserve-3d" }}
              >
              <div className="relative overflow-hidden rounded-[32px] border border-white/[0.08] bg-white/[0.035] p-7 shadow-2xl shadow-blue-950/30 backdrop-blur-2xl">
                {/* glow */}
                <div className="pointer-events-none absolute -right-20 -top-20 h-48 w-48 rounded-full bg-blue-500/20 blur-3xl" />
                <div className="pointer-events-none absolute -bottom-20 -left-20 h-48 w-48 rounded-full bg-violet-500/15 blur-3xl" />

                <div
                  className="relative"
                  style={{
                    transform: "translateZ(40px)",
                    transformStyle: "preserve-3d",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-blue-400/20 bg-blue-500/10 text-blue-300">
                      <UiIcon name="landmark" className="h-6 w-6" />
                    </div>

                    <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                      Live Practice
                    </span>
                  </div>

                  <h3 className="mt-7 text-2xl font-black">
                    Exam Mode
                  </h3>

                  <p className="mt-3 text-sm leading-6 text-slate-400">
                    Attempt full-length mocks with a proper timer and
                    section-wise performance analysis.
                  </p>

                  <div className="mt-7">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="text-slate-500">
                        Preparation
                      </span>
                      <span className="text-blue-400">Ready</span>
                    </div>

                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="h-full w-[82%] rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-violet-500 shadow-lg shadow-blue-500/30" />
                    </div>
                  </div>

                  <div className="mt-7 grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                      <div className="text-xs text-slate-500">
                        Level
                      </div>
                      <div className="mt-1 text-sm font-bold">
                        Exam Level
                      </div>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                      <div className="text-xs text-slate-500">
                        Mode
                      </div>
                      <div className="mt-1 text-sm font-bold">
                        Full Length
                      </div>
                    </div>
                  </div>
                </div>

                {/* floating dots */}
                <div
                  ref={blueDotRef}
                  className="absolute right-7 top-24 h-2 w-2 rounded-full bg-blue-400 shadow-lg shadow-blue-400/80"
                  style={{ transform: "translate3d(0, 0, 70px)" }}
                />

                <div
                  ref={violetDotRef}
                  className="absolute bottom-24 left-8 h-2 w-2 rounded-full bg-violet-400 shadow-lg shadow-violet-400/80"
                  style={{ transform: "translate3d(0, 0, 60px)" }}
                />
              </div>
            </div>
            )}
          </div>
        </div>
      </section>

      {/* ================= TEST SECTION ================= */}
      <section className="mx-auto max-w-7xl px-5 pb-20 sm:px-6">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-400">
              Available Tests
            </p>

            <h2 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              Choose Your Mock Test
            </h2>

            <p className="mt-2 text-sm text-slate-500">
              Select a test and start your {exam.name} preparation.
            </p>
          </div>

          <div className="w-fit rounded-full border border-white/[0.07] bg-white/[0.03] px-4 py-2 text-xs font-semibold text-slate-400 backdrop-blur-xl">
            {loading
              ? "Loading Tests..."
              : `${tests.length} Tests Available`}
          </div>
        </div>

        {/* LOADING */}
        {loading && (
          <div className="rounded-[28px] border border-white/[0.07] bg-white/[0.03] p-12 text-center backdrop-blur-xl">
            <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-white/10 border-t-blue-400" />

            <p className="mt-5 text-sm font-semibold text-slate-500">
              Loading mock tests...
            </p>
          </div>
        )}

        {/* ERROR */}
        {!loading && error && (
          <div className="rounded-[28px] border border-red-400/20 bg-red-500/[0.06] p-8 text-center backdrop-blur-xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-red-400/20 bg-red-500/10 text-red-400">
              <UiIcon name="triangle-alert" className="h-6 w-6" />
            </div>

            <p className="mt-3 text-sm font-semibold text-red-400">
              {error}
            </p>
          </div>
        )}

        {/* EMPTY */}
        {!loading && !error && tests.length === 0 && (
          <div className="rounded-[28px] border border-white/[0.07] bg-white/[0.03] p-12 text-center backdrop-blur-xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.04] text-slate-300">
              <UiIcon name="book-open" className="h-7 w-7" />
            </div>

            <p className="mt-4 text-sm font-semibold text-slate-400">
              No mock tests available yet.
            </p>
          </div>
        )}

        {!loading && !error && invalidTestCount > 0 && (
          <div role="status" className="mb-5 rounded-2xl border border-amber-400/20 bg-amber-500/[0.06] p-5 text-sm leading-6 text-amber-200">
            {invalidTestCount} published test{invalidTestCount === 1 ? "" : "s"} could not be listed because its configuration or question data is incomplete. Please review the test configuration before publishing.
          </div>
        )}

        {/* TESTS */}
        {!loading && !error && tests.length > 0 && (
          <div className="space-y-5">
            {tests.map((test, index) => {
              const mockId = getTestRouteIdentifier(
                examSlug,
                test.slug,
                test.title,
                index + 1,
              );
              const mockNumber =
                getMockTestNumber(test.slug, test.title) ?? index + 1;
              const displayMetadata = getDistinctDisplayMetadata([
                test.stage,
                test.variant_name,
                test.paper,
                test.session,
              ]);

              if (!getMockIdFromTestSlug(test.slug, examSlug)) {
                return null;
              }

              const accents = [
                {
                  line: "from-blue-500 via-indigo-500 to-violet-500",
                  badge:
                    "border-blue-400/20 bg-blue-500/10 text-blue-300",
                  glow: "hover:border-blue-400/20 hover:shadow-blue-950/30",
                  button:
                    "from-blue-500 to-indigo-600 hover:from-blue-400 hover:to-indigo-500",
                },
                {
                  line: "from-indigo-500 via-violet-500 to-fuchsia-500",
                  badge:
                    "border-indigo-400/20 bg-indigo-500/10 text-indigo-300",
                  glow:
                    "hover:border-indigo-400/20 hover:shadow-indigo-950/30",
                  button:
                    "from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500",
                },
                {
                  line: "from-violet-500 via-purple-500 to-fuchsia-500",
                  badge:
                    "border-violet-400/20 bg-violet-500/10 text-violet-300",
                  glow:
                    "hover:border-violet-400/20 hover:shadow-violet-950/30",
                  button:
                    "from-violet-500 to-purple-600 hover:from-violet-400 hover:to-purple-500",
                },
              ];

              const accent = accents[index % accents.length];

              return (
                <motion.div
                  key={test.id}
                  layoutId={getMockTestLayoutId(examSlug, test.id)}
                  whileHover={{ y: -3 }}
                  transition={spatialSpring}
                  className={`group relative overflow-hidden rounded-[28px] border border-white/[0.07] bg-white/[0.03] shadow-2xl shadow-black/20 backdrop-blur-2xl transition-colors duration-300 ${accent.glow}`}
                >
                  {/* top gradient */}
                  <div
                    className={`h-1 bg-gradient-to-r ${accent.line}`}
                  />

                  <div className="p-6 sm:p-8">
                    <div className="flex flex-col gap-7 lg:flex-row lg:items-center lg:justify-between">
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center gap-3">
                          <span
                            className={`rounded-full border px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider ${accent.badge}`}
                          >
                            Mock Test {mockNumber}
                          </span>
                          <TestDifficultyBadge difficulty={test.difficulty_level} />
                          {displayMetadata.map((value) => (
                            <span
                              key={value}
                              className={`rounded-full border px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider ${accent.badge}`}
                            >
                              {value}
                            </span>
                          ))}
                          <span
                            className={`rounded-full border px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider ${
                              test.access_type === "premium"
                                ? "border-amber-400/20 bg-amber-500/10 text-amber-300"
                                : "border-emerald-400/20 bg-emerald-500/10 text-emerald-300"
                            }`}
                          >
                            {test.access_type === "premium"
                              ? "Premium"
                              : "Free"}
                          </span>
                          {test.access_type === "premium" ? (
                            <span className="rounded-full border border-amber-400/20 bg-amber-500/[0.06] px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-200">
                              Premium access required
                            </span>
                          ) : (
                            <span className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400 shadow-lg shadow-emerald-400/60" />
                              Available Now
                            </span>
                          )}
                        </div>

                        <h3 className="mt-5 text-2xl font-black tracking-tight sm:text-3xl">
                          {test.title}
                        </h3>

                        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-500">
                          {test.is_skill_test
                            ? "This blueprint-defined module is a skill test, not an MCQ test. Review its duration and official notes before preparing."
                            : `Full-length ${exam.overviewTitle} practice test with a fresh set of questions for additional preparation.`}
                        </p>

                        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <div className="rounded-2xl border border-white/[0.05] bg-white/[0.025] p-4 transition hover:bg-white/[0.045]">
                            <div className="flex items-center gap-3">
                              <UiIcon name="file-text" className="h-5 w-5 text-slate-400" />

                              <div>
                                <p className="text-[10px] uppercase tracking-wider text-slate-600">
                                  Questions
                                </p>

                                <p className="mt-1 text-sm font-bold text-slate-200">
                                  {test.is_skill_test
                                    ? "Skill test"
                                    : test.total_questions ?? "—"}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="rounded-2xl border border-white/[0.05] bg-white/[0.025] p-4 transition hover:bg-white/[0.045]">
                            <div className="flex items-center gap-3">
                              <UiIcon name="clock" className="h-5 w-5 text-slate-400" />

                              <div>
                                <p className="text-[10px] uppercase tracking-wider text-slate-600">
                                  Duration
                                </p>

                                <p className="mt-1 text-sm font-bold text-slate-200">
                                  {test.duration_seconds !== null
                                    ? `${test.duration_seconds / 60} Minutes${test.timing_mode === "sectional" ? " · timed sections" : ""}`
                                    : "—"}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="rounded-2xl border border-white/[0.05] bg-white/[0.025] p-4 transition hover:bg-white/[0.045]">
                            <div className="flex items-center gap-3">
                              <UiIcon name="layers" className="h-5 w-5 text-slate-400" />

                              <div>
                                <p className="text-[10px] uppercase tracking-wider text-slate-600">
                                  Sections
                                </p>

                                <p className="mt-1 text-sm font-bold text-slate-200">
                                  {test.section_count !== null
                                    ? `${test.section_count} Sections`
                                    : "No section breakdown"}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="rounded-2xl border border-white/[0.05] bg-white/[0.025] p-4 transition hover:bg-white/[0.045]">
                            <div className="flex items-center gap-3">
                              <UiIcon name="lock" className="h-5 w-5 text-slate-400" />
                              <div>
                                <p className="text-[10px] uppercase tracking-wider text-slate-600">
                                  Timing mode
                                </p>
                                <p className="mt-1 text-sm font-bold text-slate-200">
                                  {test.timing_mode === "sectional"
                                    ? "Sectional · locked sections"
                                    : test.section_count
                                      ? "Overall · free section switching"
                                      : "Overall timer"}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="rounded-2xl border border-white/[0.05] bg-white/[0.025] p-4 transition hover:bg-white/[0.045]">
                            <div className="flex items-center gap-3">
                              <UiIcon name="flag" className="h-5 w-5 text-slate-400" />
                              <div>
                                <p className="text-[10px] uppercase tracking-wider text-slate-600">
                                  Maximum Marks
                                </p>
                                <p className="mt-1 text-sm font-bold text-slate-200">
                                  {test.total_marks === null
                                    ? "—"
                                    : formatMarks(test.total_marks)}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="rounded-2xl border border-white/[0.05] bg-white/[0.025] p-4 transition hover:bg-white/[0.045]">
                            <div className="flex items-center gap-3">
                              <UiIcon name="target" className="h-5 w-5 text-slate-400" />
                              <div>
                                <p className="text-[10px] uppercase tracking-wider text-slate-600">
                                  Marking
                                </p>
                                <p className="mt-1 text-sm font-bold text-slate-200">
                                  {test.score_per_correct === null
                                    ? "—"
                                    : `+${formatMarks(test.score_per_correct)} / ${
                                        test.negative_marks === 0
                                          ? "no penalty"
                                          : test.negative_marks === null
                                            ? "penalty not set"
                                            : `−${formatMarks(test.negative_marks)}`
                                      }`}
                                </p>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* CTA */}
                      <div className="lg:w-[190px] lg:flex-shrink-0">
                        <Link
                          href={`/test/${examSlug}/${mockId}/instructions`}
                          className={`flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r px-7 py-4 text-sm font-bold text-white shadow-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl ${accent.button}`}
                        >
                          {test.is_skill_test
                            ? test.is_descriptive_test
                              ? "Start Descriptive Test"
                              : "View Skill Test"
                            : test.access_type === "premium"
                            ? "Premium Access"
                            : "Start Test"}

                          <span className="text-lg transition-transform duration-300 group-hover:translate-x-1">
                            →
                          </span>
                        </Link>

                        <p className="mt-3 text-center text-[11px] leading-5 text-slate-500">
                          {test.is_skill_test
                            ? test.is_descriptive_test
                              ? "Typed responses · manually evaluated"
                              : "This skill test is informational; MCQ test-taking is unavailable"
                            : test.access_type === "premium"
                            ? "Active Premium entitlement required"
                            : "Read instructions before starting"}
                        </p>
                      </div>
                    </div>
                </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>

      {/* ================= FEATURES ================= */}
      <section className="border-y border-white/[0.06] bg-white/[0.015]">
        <div className="mx-auto grid max-w-7xl grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              {
                icon: "target",
                title: "Exam Focused",
                text: "Practice in an exam-oriented environment.",
              },
              {
                icon: "clock",
                title: "Real Timer",
                text: "Attempt tests with a proper countdown timer.",
              },
              {
                icon: "bar-chart",
                title: "Detailed Results",
                text: "Analyze your performance after every test.",
              },
              {
                icon: "layers",
                title: "Multiple Sections",
                text: "Practice with the sections configured for each individual mock.",
              },
            ] satisfies Array<{ icon: UiIconName; title: string; text: string }>
          ).map((feature, index) => (
            <div
              key={feature.title}
              className={`p-7 text-center transition duration-300 hover:bg-white/[0.025] ${
                index !== 3
                  ? "border-b border-white/[0.06] lg:border-b-0 lg:border-r"
                  : ""
              }`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.04] text-blue-300 shadow-lg transition duration-300 hover:-translate-y-1 hover:scale-105">
                <UiIcon name={feature.icon} className="h-5 w-5" />
              </div>

              <h4 className="mt-4 font-bold">
                {feature.title}
              </h4>

              <p className="mx-auto mt-2 max-w-[190px] text-xs leading-5 text-slate-500">
                {feature.text}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ================= FOOTER ================= */}
      <footer className="border-t border-white/[0.06] bg-[#020617] py-10">
        <div className="mx-auto max-w-7xl px-5 text-center">
          <div className="flex items-center justify-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-sm font-black">
              G
            </div>

            <span className="font-bold text-slate-300">
              Govt Mock Test
            </span>
          </div>

          <p className="mt-3 text-xs text-slate-600">
            Practice smarter. Prepare better.
          </p>

          <p className="mt-4 text-xs text-slate-700">
            © 2026 Govt Mock Test. All rights reserved.
          </p>
        </div>
      </footer>
    </main>
  );
}