"use client";

import Link from "@/components/MotionLink";
import { useEffect, useState } from "react";
import { getTestRouteIdentifier } from "@/lib/exams";
import DescriptivePaperWorkspace from "@/components/upsc/DescriptivePaperWorkspace";

type BlueprintSection = {
  section_code: string;
  section_name: string;
  question_count: number | null;
  total_marks: number | null;
  duration_minutes: number | null;
  metadata: unknown;
};

type Blueprint = {
  id: number;
  stage_code: string;
  stage_name: string;
  paper_code: string;
  paper_name: string;
  duration_minutes: number | null;
  total_questions: number | null;
  total_marks: number | null;
  correct_marks: number | null;
  negative_marks: number | null;
  notes: string | null;
  metadata: unknown;
  sections: BlueprintSection[];
};

type ObjectiveTest = {
  id: number;
  title: string;
  slug: string;
  display_order: number;
  access_type: "free" | "premium";
  premium_access_granted: boolean;
  stage_name: string | null;
  variant_name: string | null;
  paper: string | null;
  paper_label: string | null;
  session: string | null;
};

type Props = {
  pathSegments: string[];
};

const examBasePath = "/exams/catalog/upsc-civil-services/upsc-cse";
const categories = ["general_mock", "pyq", "most_expected"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalize(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function metadataRecord(value: unknown) {
  return isRecord(value) ? value : {};
}

function isBlueprint(value: unknown): value is Blueprint {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.stage_code === "string" &&
    typeof value.stage_name === "string" &&
    typeof value.paper_code === "string" &&
    typeof value.paper_name === "string" &&
    (value.duration_minutes === null ||
      typeof value.duration_minutes === "number") &&
    (value.total_questions === null ||
      typeof value.total_questions === "number") &&
    (value.total_marks === null || typeof value.total_marks === "number") &&
    (value.correct_marks === null || typeof value.correct_marks === "number") &&
    (value.negative_marks === null ||
      typeof value.negative_marks === "number") &&
    (value.notes === null || typeof value.notes === "string") &&
    Array.isArray(value.sections)
  );
}

function displayPaperName(blueprint: Blueprint) {
  const names: Record<string, string> = {
    "gs-paper-1": "Paper 1 — General Studies Paper I",
    csat: "Paper 2 — CSAT",
    "gs-1": "GS-I",
    "gs-2": "GS-II",
    "gs-3": "GS-III",
    "gs-4": "GS-IV",
  };
  return names[blueprint.paper_code] ?? blueprint.paper_name;
}

function displayPaperSubtitle(blueprint: Blueprint) {
  return blueprint.paper_code === "csat" ||
    ["gs-1", "gs-2", "gs-3", "gs-4"].includes(blueprint.paper_code)
    ? blueprint.paper_name
    : null;
}

function isQualifying(blueprint: Blueprint) {
  return (
    metadataRecord(blueprint.metadata).qualifying_only === true ||
    blueprint.sections.some(
      (section) => metadataRecord(section.metadata).qualifying_only === true,
    )
  );
}

function isDescriptive(blueprint: Blueprint) {
  return metadataRecord(blueprint.metadata).answer_mode === "descriptive_text";
}

function topicList(blueprint: Blueprint) {
  return blueprint.sections.flatMap((section) => {
    const topics = metadataRecord(section.metadata).topics;
    return Array.isArray(topics)
      ? topics.filter((topic): topic is string => typeof topic === "string")
      : [];
  });
}

function paperAliases(blueprint: Blueprint) {
  switch (blueprint.paper_code) {
    case "gs-paper-1":
      return [
        "general studies paper i",
        "general studies paper 1",
        "gs paper i",
        "gs paper 1",
      ];
    case "csat":
      return ["csat", "civil services aptitude test", "paper 2"];
    default:
      return [normalize(blueprint.paper_name), normalize(blueprint.paper_code)];
  }
}

function belongsToPaper(test: ObjectiveTest, blueprint: Blueprint) {
  const testStage = normalize(test.stage_name ?? "");
  if (
    testStage &&
    testStage !== normalize(blueprint.stage_name) &&
    testStage !== normalize(blueprint.stage_code)
  ) {
    return false;
  }
  const identity = normalize(
    [
      test.title,
      test.slug,
      test.paper ?? "",
      test.paper_label ?? "",
      test.variant_name ?? "",
    ].join(" "),
  );
  return paperAliases(blueprint).some(
    (alias) => alias && identity.includes(alias),
  );
}

function PaperMetadata({ blueprint }: { blueprint: Blueprint }) {
  const qualifying = isQualifying(blueprint);
  const topics = topicList(blueprint);
  const metadata = metadataRecord(blueprint.metadata);
  const sectionMetadata = blueprint.sections.map((section) =>
    metadataRecord(section.metadata),
  );
  const qualifyingPercentValue =
    typeof metadata.qualifying_percentage === "number"
      ? metadata.qualifying_percentage
      : sectionMetadata.find(
          (item) => typeof item.qualifying_percentage === "number",
        )?.qualifying_percentage;
  const qualifyingPercent =
    typeof qualifyingPercentValue === "number" ? qualifyingPercentValue : null;

  return (
    <>
      <div className="mt-5 flex flex-wrap gap-2 text-xs">
        <span className="rounded-full border border-blue-200/20 bg-blue-200/[0.06] px-3 py-1.5 font-semibold text-blue-100">
          {isDescriptive(blueprint) ? "Descriptive" : "Objective"}
        </span>
        {blueprint.stage_code === "prelims" && (
          <span
            className={`rounded-full border px-3 py-1.5 font-semibold ${qualifying ? "border-amber-200/20 bg-amber-200/[0.06] text-amber-100" : "border-emerald-200/20 bg-emerald-200/[0.06] text-emerald-100"}`}
          >
            {qualifying ? "Qualifying" : "Merit-deciding"}
          </span>
        )}
        {blueprint.stage_code === "mains" && qualifying && (
          <span className="rounded-full border border-amber-200/20 bg-amber-200/[0.06] px-3 py-1.5 font-semibold text-amber-100">
            Qualifying
          </span>
        )}
      </div>
      <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {blueprint.total_questions !== null && (
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            <dt className="text-[10px] uppercase tracking-wider text-slate-500">
              Questions
            </dt>
            <dd className="mt-1 text-sm font-semibold text-white">
              {blueprint.total_questions}
            </dd>
          </div>
        )}
        {blueprint.total_marks !== null && (
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            <dt className="text-[10px] uppercase tracking-wider text-slate-500">
              Maximum marks
            </dt>
            <dd className="mt-1 text-sm font-semibold text-white">
              {blueprint.total_marks}
            </dd>
          </div>
        )}
        {blueprint.duration_minutes !== null && (
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            <dt className="text-[10px] uppercase tracking-wider text-slate-500">
              Paper duration
            </dt>
            <dd className="mt-1 text-sm font-semibold text-white">
              {blueprint.duration_minutes / 60} hours
            </dd>
          </div>
        )}
        {!isDescriptive(blueprint) && blueprint.correct_marks !== null && (
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            <dt className="text-[10px] uppercase tracking-wider text-slate-500">
              Marking
            </dt>
            <dd className="mt-1 text-sm font-semibold text-white">
              +{blueprint.correct_marks} correct · −
              {blueprint.negative_marks ?? 0} wrong
            </dd>
          </div>
        )}
      </dl>
      {qualifyingPercent !== null && (
        <p className="mt-4 text-sm font-semibold text-amber-100">
          Minimum qualifying score: {qualifyingPercent}%
        </p>
      )}
      {blueprint.notes && (
        <p className="mt-4 text-sm leading-6 text-slate-400">
          {blueprint.notes}
        </p>
      )}
      {topics.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Topics
          </h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {topics.map((topic) => (
              <li
                key={topic}
                className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-xs text-slate-300"
              >
                {topic}
              </li>
            ))}
          </ul>
        </div>
      )}
      {isDescriptive(blueprint) && (
        <p className="mt-5 rounded-xl border border-cyan-200/15 bg-cyan-200/[0.04] p-4 text-sm leading-6 text-cyan-50">
          Descriptive answers are not scored automatically. Marks and evaluator
          notes appear after human evaluation.
        </p>
      )}
    </>
  );
}

export default function UPSCExamExperience({ pathSegments }: Props) {
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [objectiveTestsResult, setObjectiveTestsResult] = useState<{
    blueprintId: number;
    tests: ObjectiveTest[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    async function loadBlueprints() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/exams/upsc-cse/blueprints", {
          cache: "no-store",
        });
        const payload: unknown = await response.json();
        if (
          !response.ok ||
          !isRecord(payload) ||
          !Array.isArray(payload.blueprints)
        ) {
          throw new Error(
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Unable to load UPSC paper configuration.",
          );
        }
        const valid = payload.blueprints.filter(isBlueprint);
        if (active) setBlueprints(valid);
      } catch (loadError) {
        if (active)
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load UPSC paper configuration.",
          );
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadBlueprints();
    return () => {
      active = false;
    };
  }, []);

  const stageCode = pathSegments[0] ?? "";
  const paperCode = pathSegments[1] ?? "";
  const stageBlueprints = blueprints.filter(
    (item) => item.stage_code === stageCode,
  );
  const selectedBlueprint =
    stageBlueprints.find((item) => item.paper_code === paperCode) ?? null;
  const isPrelimsPaper =
    selectedBlueprint?.stage_code === "prelims" &&
    !isDescriptive(selectedBlueprint);

  useEffect(() => {
    if (!isPrelimsPaper || !selectedBlueprint) {
      return;
    }
    const prelimsBlueprint = selectedBlueprint;
    let active = true;
    async function loadObjectiveTests() {
      const responses = await Promise.allSettled(
        categories.map(async (category) => {
          const response = await fetch(
            `/api/tests/upsc-cse?category=${category}&includePremiumAccess=true`,
            { cache: "no-store" },
          );
          if (!response.ok)
            throw new Error("Unable to load published objective tests.");
          const payload: unknown = await response.json();
          return isRecord(payload) && Array.isArray(payload.tests)
            ? payload.tests
            : [];
        }),
      );
      const tests = responses.flatMap((response) =>
        response.status === "fulfilled" ? response.value : [],
      );
      const valid = tests.filter(
        (test): test is ObjectiveTest =>
          isRecord(test) &&
          typeof test.id === "number" &&
          typeof test.title === "string" &&
          typeof test.slug === "string" &&
          typeof test.display_order === "number" &&
          (test.access_type === "free" || test.access_type === "premium") &&
          typeof test.premium_access_granted === "boolean" &&
          (test.stage_name === null || typeof test.stage_name === "string") &&
          (test.variant_name === null ||
            typeof test.variant_name === "string") &&
          (test.paper === null || typeof test.paper === "string") &&
          (test.paper_label === null || typeof test.paper_label === "string"),
      );
      if (active) {
        setObjectiveTestsResult({
          blueprintId: prelimsBlueprint.id,
          tests: valid.filter((test) =>
            belongsToPaper(test, prelimsBlueprint),
          ),
        });
      }
    }
    void loadObjectiveTests();
    return () => {
      active = false;
    };
  }, [isPrelimsPaper, selectedBlueprint]);

  const objectiveTests =
    isPrelimsPaper &&
    selectedBlueprint &&
    objectiveTestsResult?.blueprintId === selectedBlueprint.id
      ? objectiveTestsResult.tests
      : [];
  const testsLoading =
    isPrelimsPaper &&
    selectedBlueprint !== null &&
    objectiveTestsResult?.blueprintId !== selectedBlueprint.id;

  const basePage = (
    <main className="min-h-screen bg-[#050a14] px-4 py-8 text-white sm:px-8 sm:py-12">
      <div className="mx-auto max-w-6xl">
        <Link
          href={
            pathSegments.length === 2
              ? `${examBasePath}/${pathSegments[0]}`
              : pathSegments.length === 1
                ? examBasePath
                : "/exams/catalog/upsc-civil-services"
          }
          className="inline-flex min-h-9 items-center text-sm font-semibold text-cyan-200 hover:text-cyan-100"
        >
          ←{" "}
          {pathSegments.length === 2
            ? "Back to stage"
            : pathSegments.length === 1
              ? "Back to CSE"
              : "Back to exam groups"}
        </Link>
        <p className="mt-6 text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-200">
          UPSC / Civil Services
        </p>
        <h1 className="mt-2 text-3xl font-black text-white sm:text-4xl">
          UPSC Civil Services Examination (CSE)
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
          Prelims is objective; Mains is descriptive answer writing. Browse each
          stage and paper separately.
        </p>
        {error && (
          <p
            role="alert"
            className="mt-6 rounded-xl border border-rose-300/20 bg-rose-300/[0.05] p-4 text-sm text-rose-100"
          >
            {error}
          </p>
        )}
        {loading ? (
          <p className="mt-8 rounded-xl border border-white/10 bg-white/[0.03] p-5 text-sm text-slate-400">
            Loading UPSC paper configuration…
          </p>
        ) : !error && blueprints.length === 0 ? (
          <p className="mt-8 rounded-xl border border-dashed border-white/10 p-5 text-sm text-slate-400">
            No UPSC paper blueprints are available.
          </p>
        ) : null}
        {!loading && !error && pathSegments.length === 0 && (
          <div className="mt-8 grid gap-5 md:grid-cols-2">
            {[
              {
                code: "prelims",
                title: "Prelims",
                text: "Objective screening papers. GS-I is merit-deciding; CSAT is qualifying.",
              },
              {
                code: "mains",
                title: "Mains",
                text: "Descriptive written papers with timed answer writing and human evaluation.",
              },
            ].map((stage) => {
              const stagePapers = blueprints.filter(
                (item) => item.stage_code === stage.code,
              );
              return (
                <Link
                  key={stage.code}
                  href={`${examBasePath}/${stage.code}`}
                  className="group flex min-h-56 flex-col rounded-2xl border border-white/[0.09] bg-[#0b1629] p-6 transition hover:border-cyan-200/25"
                >
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-200">
                    {stage.code === "prelims"
                      ? "Objective stage"
                      : "Descriptive stage"}
                  </span>
                  <h2 className="mt-3 text-2xl font-bold">{stage.title}</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-400">
                    {stage.text}
                  </p>
                  <p className="mt-auto pt-5 text-xs text-slate-500">
                    {stagePapers.length} configured papers
                  </p>
                </Link>
              );
            })}
          </div>
        )}
        {!loading &&
          !error &&
          pathSegments.length === 1 &&
          (stageCode === "prelims" || stageCode === "mains") && (
            <section className="mt-8">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.08] pb-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-200">
                    {stageCode === "prelims"
                      ? "Objective examination"
                      : "Descriptive examination"}
                  </p>
                  <h2 className="mt-1 text-2xl font-bold">
                    {stageCode === "prelims"
                      ? "Prelims papers"
                      : "Mains papers"}
                  </h2>
                </div>
                <p className="max-w-lg text-sm text-slate-400">
                  Paper details are loaded from the UPSC blueprints in Supabase.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {stageBlueprints.map((blueprint) => (
                  <Link
                    key={blueprint.id}
                    href={`${examBasePath}/${stageCode}/${blueprint.paper_code}`}
                    className="flex min-h-48 flex-col rounded-xl border border-white/[0.08] bg-[#0b1629] p-5 transition hover:border-cyan-200/25"
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                      {isDescriptive(blueprint) ? "Descriptive" : "Objective"}
                      {isQualifying(blueprint)
                        ? " · Qualifying"
                        : stageCode === "prelims"
                          ? " · Merit-deciding"
                          : ""}
                    </span>
                    <h3 className="mt-3 text-lg font-bold">
                      {displayPaperName(blueprint)}
                    </h3>
                    {displayPaperSubtitle(blueprint) && (
                      <p className="mt-1 text-xs text-slate-400">
                        {displayPaperSubtitle(blueprint)}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-slate-400">
                      {blueprint.total_marks ?? "—"} marks ·{" "}
                      {blueprint.duration_minutes ?? "—"} minutes
                      {blueprint.total_questions === null
                        ? ""
                        : ` · ${blueprint.total_questions} questions`}
                    </p>
                    <span className="mt-auto pt-4 text-sm font-semibold text-cyan-200">
                      View paper <span aria-hidden="true">→</span>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        {!loading &&
          !error &&
          pathSegments.length === 2 &&
          selectedBlueprint && (
            <article className="mt-8 rounded-2xl border border-white/[0.09] bg-[#0b1629] p-5 sm:p-7">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-200">
                {selectedBlueprint.stage_name} ·{" "}
                {isDescriptive(selectedBlueprint) ? "Descriptive" : "Objective"}
              </p>
              <h2 className="mt-2 text-2xl font-bold">
                {displayPaperName(selectedBlueprint)}
              </h2>
              {displayPaperSubtitle(selectedBlueprint) && (
                <p className="mt-1 text-sm text-slate-400">
                  {displayPaperSubtitle(selectedBlueprint)}
                </p>
              )}
              <PaperMetadata blueprint={selectedBlueprint} />
              {selectedBlueprint.stage_code === "mains" &&
              isDescriptive(selectedBlueprint) ? (
                <DescriptivePaperWorkspace blueprint={selectedBlueprint} />
              ) : (
                <section className="mt-7 border-t border-white/[0.08] pt-5">
                  <h3 className="text-lg font-bold">
                    Available objective tests
                  </h3>
                  {testsLoading ? (
                    <p className="mt-3 text-sm text-slate-400">
                      Loading published tests…
                    </p>
                  ) : objectiveTests.length > 0 ? (
                    <div className="mt-3 space-y-3">
                      {objectiveTests.map((test, index) => {
                        const routeIdentifier = getTestRouteIdentifier(
                          "upsc-cse",
                          test.slug,
                          test.title,
                          index + 1,
                        );
                        const locked =
                          test.access_type === "premium" &&
                          !test.premium_access_granted;
                        return (
                          <div
                            key={test.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] p-4"
                          >
                            <div>
                              <p className="font-semibold text-white">
                                {test.title}
                              </p>
                              <p className="mt-1 text-xs text-slate-500">
                                {test.access_type === "premium"
                                  ? "Premium"
                                  : "Free"}
                              </p>
                            </div>
                            {locked ? (
                              <span className="text-xs font-semibold text-amber-200">
                                Premium access required
                              </span>
                            ) : (
                              <Link
                                href={`/test/upsc-cse/${routeIdentifier}/instructions`}
                                className="rounded-lg bg-cyan-300 px-4 py-2 text-sm font-bold text-slate-950"
                              >
                                Open test
                              </Link>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-3 rounded-xl border border-dashed border-white/[0.08] p-4 text-sm leading-6 text-slate-400">
                      No published practice tests are currently available for
                      this paper. Paper configuration is ready; published tests
                      will appear here.
                    </p>
                  )}
                </section>
              )}
            </article>
          )}
        {!loading &&
          !error &&
          pathSegments.length > 0 &&
          !(
            (pathSegments.length === 1 &&
              (stageCode === "prelims" || stageCode === "mains")) ||
            (pathSegments.length === 2 && selectedBlueprint)
          ) && (
            <p
              role="status"
              className="mt-8 rounded-xl border border-dashed border-white/10 p-5 text-sm text-slate-400"
            >
              This UPSC stage or paper is not configured.
            </p>
          )}
      </div>
    </main>
  );

  return basePage;
}
