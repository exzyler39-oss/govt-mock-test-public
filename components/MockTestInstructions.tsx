"use client";

import Link from "@/components/MotionLink";
import { useRouter } from "next/navigation";
import type { AnswerVisibilityMode } from "@/lib/answer-visibility";
import { useEffect, useRef, useState } from "react";
import BlueprintBranchSelector from "@/components/BlueprintBranchSelector";
import { UiIcon } from "@/components/icons/UiIcons";
import PremiumLoadingExperience from "@/components/PremiumLoadingExperience";
import TestDifficultyBadge from "@/components/TestDifficultyBadge";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";
import {
  getExamConfiguration,
  getAttemptStoragePrefix,
  getMockTestNumber,
  type BranchSelectionConfig,
  type DescriptiveTask,
  type ExamSlug,
  type TestSectionConfig,
} from "@/lib/exams";
import { requestExamPresentation } from "@/lib/exam-presentation";
import { formatMarks, type TestDifficulty } from "@/lib/mock-tests";

type Test = {
  id: number | string;
  title: string;
  slug: string;
  difficulty_level: TestDifficulty;
  totalQuestions: number | null;
  durationSeconds: number | null;
  scorePerCorrect: number | null;
  negativeMarks: number | null;
  totalMarks: number | null;
  blueprintId: string | null;
  variantName: string | null;
  notes: string | null;
  isSkillTest: boolean;
  isDescriptiveTest: boolean;
  hasDescriptiveComponent: boolean;
  descriptiveTasks: DescriptiveTask[];
  stage: string | null;
  paper: string | null;
  session: string | null;
  timingMode: "overall" | "sectional";
  sections: TestSectionConfig[];
  sectionOrderSequential: boolean;
  allowSectionNavigation: boolean;
  qualifyingOnly: boolean;
  qualificationThresholdPercent: number | null;
  sectionalCutoffPercent: number | null;
  blueprintMetadata: Record<string, unknown>;
  branchSelection: BranchSelectionConfig | null;
  sectionCount: number | null;
  sectionNames: string[];
  sectionQuestionCounts: Record<string, number>;
};

function getEligibilityMetadataEntries(metadata: Record<string, unknown>) {
  const entries: Array<{ label: string; value: string }> = [];

  function collect(value: unknown, path: string, relevant: boolean) {
    if (Array.isArray(value)) {
      value.forEach((item, index) =>
        collect(item, `${path} ${index + 1}`, relevant),
      );
      return;
    }

    if (value !== null && typeof value === "object") {
      for (const [key, nestedValue] of Object.entries(value)) {
        collect(
          nestedValue,
          path ? `${path} · ${key}` : key,
          relevant || /eligib|candidate|technical/i.test(key),
        );
      }
      return;
    }

    if (!relevant || value === null || value === undefined) return;
    const formattedValue =
      typeof value === "boolean"
        ? value
          ? "Yes"
          : "No"
        : String(value).trim();
    if (!formattedValue) return;

    entries.push({
      label: path.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) =>
        letter.toUpperCase(),
      ),
      value: formattedValue,
    });
  }

  collect(metadata, "", false);
  return entries;
}

export default function InstructionsPage({
  examSlug,
  mockId,
  bootstrapApiPath = null,
  attemptApiBasePath = null,
  startHref = null,
  storagePrefixOverride = null,
}: {
  examSlug: ExamSlug;
  mockId: string;
  bootstrapApiPath?: string | null;
  attemptApiBasePath?: string | null;
  startHref?: string | null;
  storagePrefixOverride?: string | null;
}) {
  const router = useRouter();
  const exam = getExamConfiguration(examSlug);
  const storagePrefix =
    storagePrefixOverride ?? getAttemptStoragePrefix(examSlug, mockId);
  const targetBootstrapUrl =
    bootstrapApiPath ?? `/api/tests/${examSlug}/${mockId}`;
  const targetAttemptBaseUrl =
    attemptApiBasePath ?? `/api/tests/${examSlug}/${mockId}/attempt`;
  const targetStartUrl = startHref ?? `/test/${examSlug}/${mockId}`;

  const [test, setTest] = useState<Test | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [requiresLogin, setRequiresLogin] = useState(false);
  const [requiresPremium, setRequiresPremium] = useState(false);
  const [mockNumber, setMockNumber] = useState<number | null>(null);
  const [selectedBranch, setSelectedBranch] = useState("");
  const [answerVisibilityMode, setAnswerVisibilityMode] =
    useState<AnswerVisibilityMode>("exam");
  const [activeAttemptMode, setActiveAttemptMode] =
    useState<AnswerVisibilityMode | null>(null);
  const [checkingActiveAttempt, setCheckingActiveAttempt] = useState(true);
  const [activeAttemptError, setActiveAttemptError] = useState("");

  const heroCardRef = useRef<HTMLDivElement>(null);
  const heroNumberRef = useRef<HTMLDivElement>(null);
  const mousePosition = useRef({ x: 0, y: 0 });
  const animationFrame = useRef<number | null>(null);
  const startingTestRef = useRef(false);
  const eligibilityMetadata = test
    ? getEligibilityMetadataEntries(test.blueprintMetadata)
    : [];
  const canStart =
    (!test?.branchSelection?.required || Boolean(selectedBranch)) &&
    !checkingActiveAttempt &&
    !activeAttemptError;
  const displayMetadata = getDistinctDisplayMetadata([
    test?.stage,
    test?.variantName,
    test?.paper,
    test?.session,
  ]);

  async function startTest() {
    if (!test || !canStart || startingTestRef.current) return;
    startingTestRef.current = true;
    sessionStorage.removeItem(`${storagePrefix}_quit_attempt_id`);
    sessionStorage.removeItem(`${storagePrefix}_orientation_locked`);
    sessionStorage.removeItem(`${storagePrefix}_fullscreen_owned`);
    if (sessionStorage.getItem(`${storagePrefix}_submitted_at`)) {
      [
        "answers",
        "time_taken",
        "submitted_at",
        "started_at",
        "submission_key",
        "attempt_saved",
        "section_state",
        "revealed_answers",
      ].forEach((key) =>
        sessionStorage.removeItem(`${storagePrefix}_${key}`),
      );
    }

    const query = new URLSearchParams({
      answerVisibilityMode,
      ...(selectedBranch ? { branch: selectedBranch } : {}),
    });

    const presentation = await requestExamPresentation(
      document.documentElement,
      true,
    );
    if (presentation.orientationLocked) {
      sessionStorage.setItem(`${storagePrefix}_orientation_locked`, "1");
    }
    if (presentation.fullscreen) {
      sessionStorage.setItem(`${storagePrefix}_fullscreen_owned`, "1");
    }

    router.replace(`${targetStartUrl}?${query.toString()}`);
  }

  useEffect(() => {
    async function loadTest() {
      try {
        const response = await fetch(
          targetBootstrapUrl,
        );

        if (response.status === 401) {
          setRequiresLogin(true);
          throw new Error("Sign in to access mock tests.");
        }
        if (response.status === 403) {
          setRequiresPremium(true);
          throw new Error("This test requires an active Premium entitlement.");
        }
        const data = await response.json();
        if (!response.ok) {
          const issueMessages = Array.isArray(data.issues)
            ? data.issues
                .map((issue: { message?: unknown }) =>
                  typeof issue?.message === "string" ? issue.message : null,
                )
                .filter((message: string | null): message is string => message !== null)
            : [];
          throw new Error(
            [
              typeof data.error === "string"
                ? data.error
                : "Failed to fetch test details",
              ...issueMessages,
            ].join(" "),
          );
        }

        if (!data.test || !Array.isArray(data.questions)) {
          throw new Error("Test details are incomplete");
        }

        let displayNumber = getMockTestNumber(
          data.test.slug,
          data.test.title,
        );
        if (
          displayNumber === null &&
          Number.isSafeInteger(data.test.display_number) &&
          data.test.display_number > 0
        ) {
          displayNumber = data.test.display_number;
        }

        if (
          (!(data.test.isDescriptiveTest ||
            (data.test.isSkillTest && !data.test.hasDescriptiveComponent)) &&
            (data.test.durationSeconds === null ||
              data.test.durationSeconds <= 0 ||
              (data.test.scorePerCorrect === null &&
                !data.test.sections.some(
                  (section: TestSectionConfig) =>
                    !section.qualifyingOnly &&
                    section.responseType === "objective" &&
                    section.marksPerQuestion !== null,
                )) ||
              (data.test.negativeMarks === null &&
                !data.test.sections.some(
                  (section: TestSectionConfig) =>
                    !section.qualifyingOnly &&
                    section.responseType === "objective" &&
                    section.negativeMarks !== null,
                ))))
        ) {
          setError("Test settings are not configured yet.");
          return;
        }

        setTest({
          ...data.test,
          id: data.test.id,
          slug: data.test.slug,
          totalQuestions:
            data.test.totalQuestions ??
            (data.test.isDescriptiveTest ||
              (data.test.isSkillTest && !data.test.hasDescriptiveComponent)
              ? null
              : data.questions.length),
          sectionQuestionCounts: data.questions.reduce(
            (counts: Record<string, number>, question: { section?: string }) => {
              if (question.section) {
                counts[question.section] =
                  (counts[question.section] ?? 0) + 1;
              }

              return counts;
            },
            {},
          ),
        });
        setMockNumber(displayNumber);
      } catch (err) {
        console.error("Failed to load test:", err);
        setError(err instanceof Error ? err.message : "Failed to load test");
      } finally {
        setLoading(false);
      }
    }

    loadTest();
  }, [examSlug, mockId, targetBootstrapUrl]);

  useEffect(() => {
    const controller = new AbortController();

    async function checkActiveAttempt() {
      setCheckingActiveAttempt(true);
      setActiveAttemptError("");
      try {
        const response = await fetch(
          `${targetAttemptBaseUrl}/active`,
          { cache: "no-store", signal: controller.signal },
        );
        const payload: unknown = await response.json();
        if (!response.ok) {
          const message =
            payload !== null &&
            typeof payload === "object" &&
            !Array.isArray(payload) &&
            "error" in payload &&
            typeof payload.error === "string"
              ? payload.error
              : "Unable to check for an active attempt.";
          throw new Error(message);
        }
        if (
          payload === null ||
          typeof payload !== "object" ||
          Array.isArray(payload) ||
          !("activeAttempt" in payload)
        ) {
          throw new Error("Unable to verify the active attempt.");
        }

        const activeAttempt = payload.activeAttempt;
        if (
          activeAttempt !== null &&
          typeof activeAttempt === "object" &&
          !Array.isArray(activeAttempt) &&
          "answer_visibility_mode" in activeAttempt
        ) {
          const mode =
            activeAttempt.answer_visibility_mode === "learning"
              ? "learning"
              : "exam";
          setActiveAttemptMode(mode);
          setAnswerVisibilityMode(mode);
        } else {
          setActiveAttemptMode(null);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Unable to check active test attempt:", error);
        setActiveAttemptError(
          error instanceof Error
            ? error.message
            : "Unable to check for an active attempt.",
        );
      } finally {
        if (!controller.signal.aborted) setCheckingActiveAttempt(false);
      }
    }

    void checkActiveAttempt();
    return () => controller.abort();
  }, [examSlug, mockId, targetAttemptBaseUrl]);

  function handleMouseMove(e: React.MouseEvent<HTMLElement>) {
    if (
      !window.matchMedia("(hover: hover) and (pointer: fine)").matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    mousePosition.current = {
      x: (e.clientX / window.innerWidth - 0.5) * 2,
      y: (e.clientY / window.innerHeight - 0.5) * 2,
    };
    if (animationFrame.current !== null) return;
    animationFrame.current = window.requestAnimationFrame(() => {
      animationFrame.current = null;
      const { x, y } = mousePosition.current;
      if (heroCardRef.current) {
        heroCardRef.current.style.willChange = "transform";
        heroCardRef.current.style.transform =
          `perspective(1400px) rotateX(${y * -1.5}deg) rotateY(${x * 2}deg)`;
      }
      if (heroNumberRef.current) {
        heroNumberRef.current.style.willChange = "transform";
        heroNumberRef.current.style.transform =
          `translate3d(${x * 8}px, ${y * 8}px, 0)`;
      }
    });
  }

  function handleMouseLeave() {
    if (animationFrame.current !== null) {
      window.cancelAnimationFrame(animationFrame.current);
      animationFrame.current = null;
    }
    mousePosition.current = { x: 0, y: 0 };
    for (const element of [heroCardRef.current, heroNumberRef.current]) {
      element?.style.removeProperty("transform");
      element?.style.removeProperty("will-change");
    }
  }

  useEffect(
    () => () => {
      if (animationFrame.current !== null) {
        window.cancelAnimationFrame(animationFrame.current);
      }
    },
    [],
  );

  if (loading) {
    return <PremiumLoadingExperience state="instructions" />;
  }

  if (error || !test) {
    if (requiresPremium) {
      return (
        <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#020617] px-5 py-12 text-white">
          <div className="absolute left-1/4 top-1/4 h-72 w-72 rounded-full bg-amber-500/10 blur-[120px]" />
          <div className="absolute bottom-1/4 right-1/4 h-72 w-72 rounded-full bg-blue-600/10 blur-[120px]" />

          <section className="relative w-full max-w-2xl rounded-[32px] border border-amber-400/20 bg-slate-900/80 p-7 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-10">
            <span className="inline-flex rounded-full border border-amber-400/20 bg-amber-500/10 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">
              Premium mock test
            </span>

            <h1 className="mt-5 text-3xl font-black tracking-tight sm:text-4xl">
              Premium Access Required
            </h1>
            <p className="mt-4 text-sm leading-6 text-slate-300 sm:text-base">
              This mock test is part of Premium. An active Premium entitlement
              is required to access its questions and attempt the test.
            </p>

            <div className="mt-7 rounded-2xl border border-white/[0.07] bg-white/[0.03] p-5">
              <h2 className="font-bold text-white">Premium includes</h2>
              <ul className="mt-3 space-y-2 text-sm leading-6 text-slate-300">
                <li>• Access to Premium mock tests</li>
                <li>• Timed test-taking experience</li>
                <li>• Results and performance analysis after submission</li>
              </ul>
            </div>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/subscription"
                className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-5 py-3 text-sm font-bold text-white transition hover:brightness-110"
              >
                View Premium Plans
              </Link>
              <Link
                href={exam.listingPath}
                className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-5 py-3 text-sm font-semibold text-slate-200 transition hover:border-white/20 hover:bg-white/[0.08]"
              >
                Back to Tests
              </Link>
            </div>
          </section>
        </main>
      );
    }

    return (
      <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#020617] px-5 text-white">
        <div className="absolute left-1/4 top-1/4 h-72 w-72 rounded-full bg-blue-600/10 blur-[120px]" />
        <div className="absolute bottom-1/4 right-1/4 h-72 w-72 rounded-full bg-purple-600/10 blur-[120px]" />

        <div className="relative z-10 text-center">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl border border-red-400/20 bg-red-500/10 text-3xl">
            !
          </div>

          <h1 className="mt-6 text-3xl font-bold tracking-tight">
            {requiresLogin
              ? "Sign In Required"
              : requiresPremium
                ? "Premium Access Required"
                : "Test Not Found"}
          </h1>

          <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-400">
            {requiresLogin
              ? "Test questions and saved results are available after you sign in."
              : requiresPremium
                ? "This mock test is part of Premium. An active Premium entitlement is required to access its questions."
              : error || "The requested mock test could not be found. Please go back and select another mock test."}
          </p>

          <Link
            href={
              requiresLogin ? "/login" : exam.listingPath
            }
            className="mt-7 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-3 font-semibold text-white shadow-lg shadow-blue-950/40 transition hover:-translate-y-0.5 hover:from-blue-500 hover:to-indigo-500"
          >
            {requiresLogin ? "Sign In" : "← Back to Mock Tests"}
          </Link>
        </div>
      </main>
    );
  }

  if (
    test.isDescriptiveTest ||
    (test.isSkillTest && !test.hasDescriptiveComponent)
  ) {
    return (
      <main className="min-h-screen bg-[#020617] text-white">
        <section className="mx-auto max-w-4xl px-5 py-12 sm:px-8">
          <Link
            href={exam.listingPath}
            className="text-sm font-semibold text-blue-300 hover:text-blue-200"
          >
            ← Back to Tests
          </Link>
          <div className="mt-8 rounded-3xl border border-blue-400/15 bg-white/[0.035] p-7 sm:p-10">
            <span className="rounded-full border border-blue-400/20 bg-blue-500/10 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-blue-200">
              {test.isDescriptiveTest
                ? "Descriptive · manually evaluated"
                : "Skill test · no MCQ attempt"}
            </span>
            <TestDifficultyBadge difficulty={test.difficulty_level} />
            <h1 className="mt-5 text-3xl font-black tracking-tight sm:text-4xl">
              {test.title}
            </h1>
            <p className="mt-4 leading-7 text-slate-300">
              {test.isDescriptiveTest
                ? "Write and submit the requested responses within the configured time. Responses are saved to your authenticated attempt and are not automatically scored."
                : "This blueprint is for a practical or skill-based assessment. It is not presented as a multiple-choice test."}
            </p>
            <dl className="mt-8 grid gap-4 sm:grid-cols-2">
              {[
                ["Stage", test.stage],
                ["Paper", test.paper],
                ["Session", test.session],
                [
                  "Configured duration",
                  test.durationSeconds === null
                    ? null
                    : `${test.durationSeconds / 60} minutes`,
                ],
                [
                  "Maximum marks",
                  test.totalMarks === null
                    ? null
                    : formatMarks(test.totalMarks),
                ],
              ]
                .filter((item): item is [string, string] => Boolean(item[1]))
                .map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4"
                  >
                    <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      {label}
                    </dt>
                    <dd className="mt-2 font-bold text-white">{value}</dd>
                  </div>
                ))}
            </dl>
            {test.notes && (
              <div className="mt-8 rounded-2xl border border-blue-400/15 bg-blue-500/[0.05] p-5">
                <h2 className="font-bold">Official blueprint notes</h2>
                <p className="mt-2 text-sm leading-6 text-slate-300">
                  {test.notes}
                </p>
              </div>
            )}
            {test.descriptiveTasks.length > 0 && (
              <div className="mt-5 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-5">
                <h2 className="font-bold">Written response tasks</h2>
                <ul className="mt-3 space-y-3 text-sm leading-6 text-slate-300">
                  {test.descriptiveTasks.map((task) => (
                    <li key={task.key}>
                      <strong className="text-white">{task.label}</strong>
                      {task.prompt && <p className="mt-1">{task.prompt}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {eligibilityMetadata.length > 0 && (
              <dl className="mt-5 grid gap-3 sm:grid-cols-2">
                {eligibilityMetadata.map(({ label, value }) => (
                  <div
                    key={`${label}:${value}`}
                    className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4"
                  >
                    <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      {label}
                    </dt>
                    <dd className="mt-2 text-sm font-bold text-white">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {test.isDescriptiveTest && (
              <Link
                href={targetStartUrl}
                className="mt-8 inline-flex min-h-12 items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-3 font-semibold text-white transition hover:brightness-110"
              >
                Start Descriptive Test →
              </Link>
            )}
          </div>
        </section>
      </main>
    );
  }

  return (
    <main
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="min-h-screen overflow-hidden bg-[#020617] text-slate-100"
    >
      {/* =========================================================
          BACKGROUND
      ========================================================= */}

      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -left-40 -top-40 h-[500px] w-[500px] rounded-full bg-blue-600/10 blur-[140px]" />

        <div className="absolute right-[-180px] top-[20%] h-[500px] w-[500px] rounded-full bg-indigo-600/10 blur-[150px]" />

        <div className="absolute bottom-[-200px] left-[30%] h-[500px] w-[500px] rounded-full bg-purple-600/10 blur-[150px]" />

        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(59,130,246,0.04),transparent_55%)]" />
      </div>

      {/* =========================================================
          MAIN CONTENT
      ========================================================= */}

      <section className="relative z-10 mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        {/* =======================================================
            HERO
        ======================================================= */}

        <div
          ref={heroCardRef}
          className="relative overflow-hidden rounded-[32px] border border-white/[0.08] bg-white/[0.035] shadow-2xl shadow-black/30 backdrop-blur-xl"
        >
          {/* Hero Glow */}

          <div className="pointer-events-none absolute -right-32 -top-32 h-80 w-80 rounded-full bg-blue-500/20 blur-[100px]" />

          <div className="pointer-events-none absolute -bottom-40 left-1/3 h-80 w-80 rounded-full bg-purple-500/10 blur-[110px]" />

          {/* Hero Grid */}

          <div className="pointer-events-none absolute inset-0 opacity-[0.035] [background-image:linear-gradient(rgba(255,255,255,0.8)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.8)_1px,transparent_1px)] [background-size:40px_40px]" />

          <div className="relative p-6 sm:p-10 lg:p-12">
            {/* Badge */}

            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/20 bg-blue-500/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-blue-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-400" />

                {exam.overviewTitle}
              </span>

              <span className="rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1.5 text-[11px] font-semibold text-slate-400">
                Mock Test {mockNumber ?? ""}
              </span>
              <TestDifficultyBadge difficulty={test.difficulty_level} />
              {displayMetadata.map((value) => (
                <span
                  key={value}
                  className="rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1.5 text-[11px] font-semibold text-slate-400"
                >
                  {value}
                </span>
              ))}
            </div>

            {/* Hero Content */}

            <div className="mt-7 grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-slate-500">
                  Test Instructions
                </p>

                <h1 className="mt-3 max-w-3xl text-3xl font-black tracking-tight text-white sm:text-5xl">
                  {test.title}
                </h1>

                <p className="mt-5 max-w-2xl text-sm leading-7 text-slate-400 sm:text-base">
                  Get ready for a complete {test.stage ?? exam.name} mock test. Read the
                  instructions carefully, manage your time wisely, and give it
                  your best shot.
                </p>
              </div>

              {/* Hero Number */}

              <div
                ref={heroNumberRef}
                className="hidden lg:block"
              >
                <div className="relative flex h-36 w-36 items-center justify-center rounded-[32px] border border-white/10 bg-white/[0.04] shadow-2xl shadow-blue-950/20 backdrop-blur-xl">
                  <div className="absolute inset-3 rounded-[24px] border border-blue-400/10" />

                  <div className="text-center">
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                      MOCK TEST
                    </p>

                    <p className="mt-1 bg-gradient-to-br from-blue-300 via-indigo-300 to-purple-300 bg-clip-text text-5xl font-black text-transparent">
                      {mockNumber ?? ""}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* =======================================================
            TEST STATS
        ======================================================= */}

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Questions</p>
            <p className="mt-1 text-2xl font-black text-white">{test.totalQuestions ?? "—"}</p>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Duration</p>
            <p className="mt-1 text-2xl font-black text-white">
              {test.durationSeconds === null ? "—" : `${test.durationSeconds / 60} min`}
              {test.timingMode === "sectional" && (
                <span className="ml-2 text-sm font-semibold text-blue-300">section timers</span>
              )}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Sections</p>
            <p className="mt-1 text-2xl font-black text-white">
              {test.sections.length > 0
                ? `${test.sections.length} Sections`
                : test.blueprintId
                  ? "Overall"
                  : test.sectionCount ?? test.sectionNames.length}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Marking</p>
            <p className="mt-1 text-lg font-black text-white">
              +{test.scorePerCorrect === null ? "—" : formatMarks(test.scorePerCorrect)} /{" "}
              {test.negativeMarks === 0
                ? "No penalty"
                : test.negativeMarks === null
                  ? "Penalty not set"
                  : `−${formatMarks(test.negativeMarks)}`}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Maximum Marks</p>
            <p className="mt-1 text-2xl font-black text-white">
              {test.totalMarks === null ? "—" : formatMarks(test.totalMarks)}
            </p>
          </div>
          {test.qualifyingOnly && (
            <div className="rounded-2xl border border-amber-300/15 bg-amber-300/[0.04] p-5">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-amber-200">
                Qualifying Only
              </p>
              <p className="mt-1 text-lg font-black text-white">
                {test.qualificationThresholdPercent === null
                  ? "Threshold unavailable"
                  : `${test.qualificationThresholdPercent}% threshold`}
              </p>
            </div>
          )}
          {test.sectionalCutoffPercent !== null && (
            <div className="rounded-2xl border border-violet-300/15 bg-violet-300/[0.04] p-5">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-violet-200">
                Sectional Cutoff
              </p>
              <p className="mt-1 text-lg font-black text-white">
                {test.sectionalCutoffPercent}% per section
              </p>
            </div>
          )}
        </div>

        <div className="mt-4 rounded-2xl border border-blue-400/15 bg-blue-500/[0.045] p-5">
          <p className="text-sm font-bold text-blue-100">
            {test.timingMode === "sectional"
              ? "Sectional Timing"
              : "Overall Timing"}
          </p>
          <p className="mt-2 text-sm leading-6 text-slate-300">
            {test.timingMode === "sectional" &&
            test.sectionOrderSequential &&
            !test.allowSectionNavigation
              ? "Each section has its own server-validated timer. Sections are locked in order; when a section expires, the test advances automatically and you cannot return to earlier sections."
              : test.timingMode === "overall" &&
                  test.sections.length > 0 &&
                  test.allowSectionNavigation
                ? "One overall timer covers the test. You can freely switch between configured sections while time remains."
                : test.timingMode === "sectional"
                  ? "Each configured section has its own timer."
                  : "One overall timer covers the test."}
          </p>
        </div>
        {test.hasDescriptiveComponent && !test.isDescriptiveTest && (
          <div
            role="note"
            className="mt-4 rounded-2xl border border-amber-300/20 bg-amber-400/[0.06] p-5 text-amber-100"
          >
            <p>
              This test includes written responses. Those responses are saved
              with your attempt and are excluded from automatic MCQ scoring
              until manually evaluated.
            </p>
            {test.descriptiveTasks.length > 0 && (
              <ul className="mt-3 space-y-2 text-sm">
                {test.descriptiveTasks.map((task) => (
                  <li key={task.key}>
                    <strong>{task.label}</strong>
                    {task.prompt && <p className="mt-1">{task.prompt}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* =======================================================
            TEST STRUCTURE
        ======================================================= */}

        <div className="mt-12">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-400">
                Test Structure
              </p>

              <h2 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-3xl">
                What You Will Face
              </h2>
            </div>

          </div>

          {test.blueprintId && test.sections.length === 0 ? (
            <p className="mt-6 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-5 text-sm leading-6 text-slate-400">
              The official blueprint does not define an exact section breakdown. This test uses the overall duration and marking configuration.
            </p>
          ) : (
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              {test.sectionNames.map((section) => {
        const sectionConfig = test.sections.find(
          (configuredSection) =>
            configuredSection.name === section,
        );
        const negativeMarks =
          sectionConfig?.negativeMarks ?? test.negativeMarks;

        return (
          <article
            key={section}
            className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.035] p-5 backdrop-blur-xl transition duration-300 hover:-translate-y-1 hover:border-blue-500/30 hover:bg-blue-500/[0.04]"
          >
            <div className="relative flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-blue-400/10 bg-blue-500/10 text-blue-300">
                  <UiIcon name="book-open" className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-bold text-white">{section}</h3>
                  <p className="mt-1 text-sm text-slate-500">
                    {test.sectionQuestionCounts[section] ?? "—"} Questions
                    {test.timingMode === "sectional" &&
                      sectionConfig?.durationSeconds !== null &&
                      sectionConfig?.durationSeconds !== undefined &&
                      ` • ${sectionConfig.durationSeconds / 60} min`}
                    {sectionConfig?.marksPerQuestion !== null &&
                      sectionConfig?.marksPerQuestion !== undefined &&
                      ` • +${formatMarks(sectionConfig.marksPerQuestion)} / ${
                        negativeMarks === 0
                          ? "No penalty"
                          : negativeMarks === null
                            ? "Penalty not set"
                            : `−${formatMarks(negativeMarks)}`
                      }`}
                    {sectionConfig?.qualificationThresholdPercent !== null &&
                      sectionConfig?.qualificationThresholdPercent !== undefined &&
                      ` • ${sectionConfig.qualificationThresholdPercent}% threshold`}
                    {sectionConfig?.qualifyingOnly &&
                      " • qualifying only; excluded from main-paper score"}
                    {sectionConfig?.responseType === "descriptive" &&
                      " • written response; manual evaluation"}
                  </p>
                </div>
              </div>
              <span className="text-xl text-slate-700 transition duration-300 group-hover:translate-x-1 group-hover:text-blue-400">
                →
              </span>
            </div>
          </article>
        );
              })}
            </div>
          )}
        </div>

        {test.notes && (
          <div className="mt-8 rounded-2xl border border-blue-400/15 bg-blue-500/[0.04] p-5">
            <h3 className="font-bold text-white">Official blueprint notes</h3>
            <p className="mt-2 text-sm leading-6 text-slate-400">{test.notes}</p>
          </div>
        )}
        {eligibilityMetadata.length > 0 && (
          <dl className="mt-5 grid gap-3 sm:grid-cols-2">
            {eligibilityMetadata.map(({ label, value }) => (
              <div
                key={`${label}:${value}`}
                className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4"
              >
                <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {label}
                </dt>
                <dd className="mt-2 text-sm font-bold text-white">{value}</dd>
              </div>
            ))}
          </dl>
        )}

        {/* =======================================================
            INSTRUCTIONS
        ======================================================= */}

        <section
          aria-labelledby="answer-visibility-title"
          className="mt-8 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-5 sm:p-6"
        >
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-400">
              Answer Visibility
            </p>
            <h2
              id="answer-visibility-title"
              className="mt-2 text-xl font-black text-white"
            >
              Choose your practice mode
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
              Choose how you want to practice. You can reveal answers while
              learning or keep them hidden for a realistic exam experience.
            </p>
            {checkingActiveAttempt && (
              <p className="mt-3 text-xs text-slate-500" aria-live="polite">
                Checking for an attempt to resume…
              </p>
            )}
            {activeAttemptMode && (
              <p
                role="status"
                className="mt-3 rounded-xl border border-blue-400/20 bg-blue-500/[0.06] p-3 text-sm leading-6 text-blue-200"
              >
                An active attempt will resume in{" "}
                {activeAttemptMode === "learning"
                  ? "Learning Mode"
                  : "Exam Mode"}
                . Its mode is fixed for that attempt.
              </p>
            )}
            {activeAttemptError && (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] p-3 text-sm leading-6 text-amber-100"
              >
                {activeAttemptError}
              </p>
            )}
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            {(
              [
                {
                  mode: "learning",
                  title: "Learning Mode",
                  description:
                    "Practice questions and reveal their correct answers whenever you need help.",
                  summary:
                    "Reveal answers while practising. You can still change your answers before submitting.",
                  features: [
                    "Show Answer is available during the test.",
                    "See the correct option, your selected answer, and Correct/Incorrect status.",
                    "View an explanation when one is available.",
                    "Continue attempting questions and change answers after revealing.",
                  ],
                },
                {
                  mode: "exam",
                  title: "Exam Mode",
                  description:
                    "Attempt the complete test without seeing answers. Review your performance after submission.",
                  summary:
                    "Answers stay hidden throughout the test. Review them after submission.",
                  features: [
                    "No Show Answer button during the test.",
                    "Correct answers and explanations stay hidden.",
                    "Review answers through the existing result flow after submission.",
                  ],
                },
              ] satisfies {
                mode: AnswerVisibilityMode;
                title: string;
                description: string;
                summary: string;
                features: string[];
              }[]
            ).map((option) => {
              const isSelected = answerVisibilityMode === option.mode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={
                    checkingActiveAttempt || Boolean(activeAttemptMode)
                  }
                  onClick={() => setAnswerVisibilityMode(option.mode)}
                  className={`rounded-2xl border p-5 text-left transition ${
                    isSelected
                      ? "border-blue-400/60 bg-blue-500/[0.09] shadow-lg shadow-blue-950/20"
                      : "border-white/[0.08] bg-black/10 hover:border-white/20 hover:bg-white/[0.03]"
                  } disabled:cursor-not-allowed disabled:opacity-70`}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="text-base font-bold text-white">
                      {option.title}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                        isSelected
                          ? "bg-blue-400/15 text-blue-300"
                          : "bg-white/[0.05] text-slate-500"
                      }`}
                    >
                      {isSelected ? "Selected" : "Select"}
                    </span>
                  </span>
                  <span className="mt-2 block text-sm leading-6 text-slate-400">
                    {option.description}
                  </span>
                  <span className="mt-3 block text-xs font-medium leading-5 text-slate-300">
                    {option.summary}
                  </span>
                  <ul className="mt-4 space-y-2 border-t border-white/[0.07] pt-4">
                    {option.features.map((feature) => (
                      <li
                        key={feature}
                        className="flex gap-2 text-xs leading-5 text-slate-400"
                      >
                        <span
                          aria-hidden="true"
                          className={
                            isSelected ? "text-blue-300" : "text-slate-600"
                          }
                        >
                          •
                        </span>
                        {feature}
                      </li>
                    ))}
                  </ul>
                </button>
              );
            })}
          </div>
        </section>

        <div className="mt-12">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-400">
              Before You Begin
            </p>

            <h2 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-3xl">
              Test Instructions
            </h2>

            <p className="mt-2 text-sm text-slate-500">
              A few things to remember before starting your attempt.
            </p>
          </div>

          <div className="mt-6 overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.025] backdrop-blur-xl">
            {/* Instruction 1 */}

            <div className="group flex gap-4 border-b border-white/[0.06] p-5 transition hover:bg-white/[0.025] sm:p-6">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-sm font-black text-white shadow-lg shadow-blue-950/40">
                01
              </div>

              <div>
                <p className="font-bold text-white">
                  Read each question carefully
                </p>

                <p className="mt-1.5 text-sm leading-6 text-slate-500">
                  Read the complete question before selecting your answer.
                  Avoid rushing through the question.
                </p>
              </div>
            </div>

            {/* Instruction 2 */}

            <div className="group flex gap-4 border-b border-white/[0.06] p-5 transition hover:bg-white/[0.025] sm:p-6">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-sm font-black text-white shadow-lg shadow-indigo-950/40">
                02
              </div>

              <div>
                <p className="font-bold text-white">
                  Navigate between questions
                </p>

                <p className="mt-1.5 text-sm leading-6 text-slate-500">
                  Use the navigation controls to move between questions and
                  review your answers whenever needed.
                </p>
              </div>
            </div>

            {/* Instruction 3 */}

            <div className="group flex gap-4 border-b border-white/[0.06] p-5 transition hover:bg-white/[0.025] sm:p-6">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-500 to-fuchsia-600 text-sm font-black text-white shadow-lg shadow-purple-950/40">
                03
              </div>

              <div>
                <p className="font-bold text-white">
                  Review before submission
                </p>

                <p className="mt-1.5 text-sm leading-6 text-slate-500">
                  Before submitting, review your selected answers and make
                  sure there are no questions you accidentally left
                  unanswered.
                </p>
              </div>
            </div>

            {/* Instruction 4 */}

            <div className="group flex gap-4 border-b border-white/[0.06] p-5 transition hover:bg-white/[0.025] sm:p-6">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-sm font-black text-white shadow-lg shadow-cyan-950/40">
                04
              </div>

              <div>
                <p className="font-bold text-white">
                  Keep an eye on the timer
                </p>

                <p className="mt-1.5 text-sm leading-6 text-slate-500">
                  Manage your time carefully. The test will automatically end
                  when the timer reaches zero.
                </p>
              </div>
            </div>

            {/* Instruction 5 */}

            <div className="group flex gap-4 p-5 transition hover:bg-white/[0.025] sm:p-6">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-sm font-black text-white shadow-lg shadow-emerald-950/40">
                05
              </div>

              <div>
                <p className="font-bold text-white">
                  Check your result after submission
                </p>

                <p className="mt-1.5 text-sm leading-6 text-slate-500">
                  Your final score and performance information will be shown
                  after you submit the test.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* =======================================================
            START TEST CTA
        ======================================================= */}

        <div className="relative mt-12 overflow-hidden rounded-[28px] border border-blue-400/10 bg-gradient-to-br from-blue-600/[0.12] via-indigo-600/[0.08] to-purple-600/[0.10] p-6 shadow-2xl shadow-blue-950/20 sm:p-8">
          {/* Glow */}

          <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-blue-500/15 blur-[90px]" />

          <div className="pointer-events-none absolute -bottom-32 left-1/3 h-64 w-64 rounded-full bg-purple-500/10 blur-[90px]" />

          <div className="relative flex flex-col gap-7 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-400/20 bg-emerald-500/10 text-lg text-emerald-400">
                  ✓
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-400">
                    Ready?
                  </p>

                  <h3 className="mt-1 text-xl font-black text-white">
                    Start your mock test
                  </h3>
                </div>
              </div>

              <p className="mt-3 max-w-xl text-sm leading-6 text-slate-400">
                Make sure you are ready for the full test before starting.
                Once you begin, your timer will start running.
                {test.timingMode === "sectional" &&
                  " Each section has its own timer and follows the configured section order."}
                {test.totalMarks !== null &&
                  ` Total marks: ${test.totalMarks}.`}
              </p>
              {test.branchSelection && (
                <div className="mt-5">
                  <BlueprintBranchSelector
                    config={test.branchSelection}
                    value={selectedBranch}
                    onChange={setSelectedBranch}
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={startTest}
              disabled={!canStart}
              className="group relative inline-flex shrink-0 items-center justify-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600 px-7 py-4 font-bold text-white shadow-xl shadow-blue-950/40 transition duration-300 hover:-translate-y-1 hover:shadow-2xl hover:shadow-blue-900/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
            >
              <span className="absolute inset-0 -translate-x-full bg-white/10 transition duration-700 group-hover:translate-x-full" />

              <span className="relative">Start Test</span>

              <span className="relative text-xl transition-transform duration-300 group-hover:translate-x-1">
                →
              </span>
            </button>
          </div>
        </div>

        {/* =======================================================
            FOOTER
        ======================================================= */}

        <div className="mt-8 pb-6 text-center">
          <p className="text-xs text-slate-600">
            Govt Mock Test
            <span className="mx-2 text-slate-700">•</span>
            {exam.overviewTitle}
            <span className="mx-2 text-slate-700">•</span>
            Mock Test {mockNumber ?? ""}
          </p>
        </div>
      </section>
    </main>
  );
}