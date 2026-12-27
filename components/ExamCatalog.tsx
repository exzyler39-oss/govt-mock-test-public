"use client";

import Link from "@/components/MotionLink";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { motion } from "framer-motion";
import TestDifficultyBadge from "@/components/TestDifficultyBadge";
import MotionPresence from "@/components/MotionPresence";
import TactileButton from "@/components/motion/TactileButton";
import { useNavigationMotion } from "@/components/NavigationMotionProvider";
import {
  ExamFlipLink,
  useOptionalExamCardFlipMorph,
  type ExamFlipPreviewCardItem,
  type ExamFlipPreviewPayload,
} from "@/components/motion/ExamCardFlipMorph";
import {
  CatalogCardIcon,
  displayCategoryName,
  getCategoryIcon,
} from "@/components/ExamCatalogIcon";
import {
  getExamSectionCtaLabel,
  getExamSectionDescription,
  getExamSectionHref,
} from "@/lib/exam-sections";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";
import {
  getMockTestPosition,
  getTestRouteIdentifier,
  type BranchSelectionConfig,
} from "@/lib/exams";
import {
  filterStateLevelExams,
  isStateLevelState,
  normalizeExamSearchText,
  STATE_LEVEL_EXAMS_BY_STATE,
  STATE_LEVEL_STATES,
} from "@/lib/state-exam-catalog";
import {
  getCachedPublicExamCatalog,
  invalidatePublicExamCatalogCache,
  loadPublicExamCatalog,
} from "@/lib/public-exam-catalog-cache";
import { isAppClientHydrated } from "@/lib/header-route-cache";
import { ExamsCatalogGridShell } from "@/components/exams/ExamsInstantShell";
import {
  formatNetworkErrorMessage,
  isAbortError,
  resilientFetch,
} from "@/lib/network-resilience";
import { MEMBERSHIP_UPDATED_EVENT } from "@/components/PremiumStatusProvider";
import type { TestDifficulty } from "@/lib/mock-tests";
import {
  getMockTestLayoutId,
  paletteMorphSpring,
  spatialSpring,
} from "@/lib/spatial-motion";
import {
  COMMAND_SEARCH_LAYOUT_ID,
  useGlobalCommandPalette,
} from "@/components/GlobalCommandPalette";

type CatalogTest = {
  id: number;
  title: string;
  slug: string;
  content_category: string | null;
  premium_access_granted: boolean;
  duration_minutes: number | null;
  total_questions: number | null;
  total_marks: number | null;
  marks_per_question: number | null;
  negative_marks: number | null;
  timing_mode: "overall" | "sectional";
  section_count: number | null;
  section_order_sequential: boolean;
  allow_section_navigation: boolean;
  qualifying_only: boolean;
  qualification_threshold_percent: number | null;
  sectional_cutoff_percent: number | null;
  branch_selection: BranchSelectionConfig | null;
  access_type: "free" | "premium";
  difficulty_level: TestDifficulty;
  exam_year: number | string | null;
  exam_shift: string | null;
  paper_label: string | null;
  stage_name: string | null;
  variant_name: string | null;
  paper: string | null;
  session: string | null;
  display_order: number;
};

type CatalogCategory = {
  code: string;
  name: string;
  description: string | null;
  display_order: number;
};

type CatalogExam = {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  display_order: number;
  categories: CatalogCategory[];
  children: CatalogExam[];
};

type CatalogGroup = {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  display_order: number;
  exams: CatalogExam[];
};

type ExamSearchResult = {
  key: string;
  name: string;
  context: string;
  href: string;
  searchText: string;
};

type ExamCatalogData = {
  groups: CatalogGroup[];
};

type TestCatalogState = {
  key: string;
  tests: CatalogTest[];
  error: string;
};

const TEST_CATALOG_CACHE_MS = 30_000;
const testCatalogMemoryCache = new Map<
  string,
  { tests: CatalogTest[]; cachedAt: number }
>();

const testCardShellClassName = "min-w-0 rounded-3xl border p-5";

type Props = {
  groupSlug?: string;
  pathSegments?: string[];
  stateFilter?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isBranchSelectionConfig(
  value: unknown,
): value is BranchSelectionConfig {
  return (
    isRecord(value) &&
    typeof value.required === "boolean" &&
    typeof value.label === "string" &&
    Array.isArray(value.options) &&
    value.options.every(
      (option) =>
        isRecord(option) &&
        typeof option.value === "string" &&
        typeof option.label === "string",
    )
  );
}

function isCatalogCategory(value: unknown): value is CatalogCategory {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    typeof value.name === "string" &&
    isNullableString(value.description) &&
    isNumber(value.display_order)
  );
}

function isCatalogExam(value: unknown): value is CatalogExam {
  return (
    isRecord(value) &&
    isNumber(value.id) &&
    typeof value.slug === "string" &&
    typeof value.name === "string" &&
    isNullableString(value.description) &&
    isNumber(value.display_order) &&
    Array.isArray(value.categories) &&
    value.categories.every(isCatalogCategory) &&
    Array.isArray(value.children) &&
    value.children.every(isCatalogExam)
  );
}

function isCatalogGroup(value: unknown): value is CatalogGroup {
  return (
    isRecord(value) &&
    isNumber(value.id) &&
    typeof value.slug === "string" &&
    typeof value.name === "string" &&
    isNullableString(value.description) &&
    isNumber(value.display_order) &&
    Array.isArray(value.exams) &&
    value.exams.every(isCatalogExam)
  );
}

function parseCatalog(value: unknown): ExamCatalogData | null {
  return isRecord(value) &&
    Array.isArray(value.groups) &&
    value.groups.every(isCatalogGroup)
    ? { groups: value.groups }
    : null;
}

function isCatalogTest(value: unknown): value is CatalogTest {
  return (
    isRecord(value) &&
    isNumber(value.id) &&
    typeof value.title === "string" &&
    typeof value.slug === "string" &&
    isNullableString(value.content_category) &&
    typeof value.premium_access_granted === "boolean" &&
    (value.duration_minutes === null || isNumber(value.duration_minutes)) &&
    (value.total_questions === null || isNumber(value.total_questions)) &&
    (value.total_marks === null || isNumber(value.total_marks)) &&
    (value.marks_per_question === null || isNumber(value.marks_per_question)) &&
    (value.negative_marks === null || isNumber(value.negative_marks)) &&
    (value.timing_mode === "overall" || value.timing_mode === "sectional") &&
    (value.section_count === null || isNumber(value.section_count)) &&
    typeof value.section_order_sequential === "boolean" &&
    typeof value.allow_section_navigation === "boolean" &&
    typeof value.qualifying_only === "boolean" &&
    (value.qualification_threshold_percent === null ||
      isNumber(value.qualification_threshold_percent)) &&
    (value.sectional_cutoff_percent === null ||
      isNumber(value.sectional_cutoff_percent)) &&
    (value.branch_selection === null ||
      isBranchSelectionConfig(value.branch_selection)) &&
    (value.access_type === "free" || value.access_type === "premium") &&
    (value.difficulty_level === "easy" ||
      value.difficulty_level === "moderate" ||
      value.difficulty_level === "hard") &&
    (value.exam_year === null ||
      typeof value.exam_year === "string" ||
      isNumber(value.exam_year)) &&
    isNullableString(value.exam_shift) &&
    isNullableString(value.paper_label) &&
    isNullableString(value.stage_name) &&
    isNullableString(value.variant_name) &&
    isNullableString(value.paper) &&
    isNullableString(value.session) &&
    isNumber(value.display_order)
  );
}

function parseTests(value: unknown): CatalogTest[] | null {
  return isRecord(value) &&
    Array.isArray(value.tests) &&
    value.tests.every(isCatalogTest)
    ? value.tests
    : null;
}

function sortByDisplayOrder<T extends { display_order: number; slug?: string }>(
  items: T[],
) {
  return [...items].sort((left, right) => {
    const tierWeight = (slug?: string) =>
      slug === "ssc-cgl" ? 2 : slug === "ssc-cgl-mains" ? 1 : 0;
    const priorityDiff = tierWeight(right.slug) - tierWeight(left.slug);
    return priorityDiff || left.display_order - right.display_order;
  });
}

function displayMetadata(test: CatalogTest, sectionCode: string) {
  const isPyq = sectionCode.toLowerCase() === "pyq";
  const values = isPyq
    ? [test.exam_year, test.exam_shift, test.paper_label]
    : [test.stage_name, test.variant_name, test.paper, test.session];
  return getDistinctDisplayMetadata(values).join(" · ");
}

type GroupVisual = {
  glowColor: string;
  accent: string;
  secondary: string;
  variant:
    | "institution"
    | "bank"
    | "rail"
    | "defence"
    | "state"
    | "teaching"
    | "regulatory"
    | "engineering";
};

const groupVisuals: Record<string, GroupVisual> = {
  ssc: {
    glowColor: "rgba(34, 211, 238, .24)",
    accent: "text-sky-300",
    secondary: "text-cyan-100",
    variant: "institution",
  },
  banking: {
    glowColor: "rgba(45, 212, 191, .24)",
    accent: "text-teal-300",
    secondary: "text-sky-100",
    variant: "bank",
  },
  railway: {
    glowColor: "rgba(192, 132, 252, .24)",
    accent: "text-violet-300",
    secondary: "text-fuchsia-200",
    variant: "rail",
  },
  "defence-exams": {
    glowColor: "rgba(52, 211, 153, .22)",
    accent: "text-emerald-300",
    secondary: "text-amber-200",
    variant: "defence",
  },
  "state-level-exams": {
    glowColor: "rgba(251, 191, 36, .24)",
    accent: "text-amber-300",
    secondary: "text-yellow-100",
    variant: "state",
  },
  "teaching-exams": {
    glowColor: "rgba(34, 211, 238, .22)",
    accent: "text-cyan-300",
    secondary: "text-sky-100",
    variant: "teaching",
  },
  "regulatory-insurance": {
    glowColor: "rgba(167, 139, 250, .24)",
    accent: "text-violet-300",
    secondary: "text-amber-200",
    variant: "regulatory",
  },
  "technical-engineering": {
    glowColor: "rgba(56, 189, 248, .24)",
    accent: "text-sky-300",
    secondary: "text-amber-200",
    variant: "engineering",
  },
};

function GroupCardVisual({ slug }: { slug: string }) {
  const visual = groupVisuals[slug] ?? {
    glowColor: "rgba(34, 211, 238, .18)",
    accent: "text-cyan-200",
    secondary: "text-sky-100",
    variant: "institution" as const,
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative flex min-h-36 items-end justify-center self-stretch overflow-hidden sm:min-h-40"
    >
      <div
        className="absolute inset-0 rounded-full opacity-80 blur-2xl transition-opacity duration-300 group-hover:opacity-100 motion-reduce:duration-0 motion-reduce:transition-none"
        style={{
          background: `radial-gradient(ellipse at 55% 65%, ${visual.glowColor} 0%, transparent 72%)`,
        }}
      />
      <svg
        viewBox="0 0 180 170"
        fill="none"
        className={`relative z-10 h-full max-h-44 w-full overflow-visible transition-transform duration-300 group-hover:scale-[1.04] motion-reduce:group-hover:scale-100 motion-reduce:duration-0 motion-reduce:transition-none ${visual.accent}`}
      >
        <path
          d="M22 135c28-18 50-23 76-16 21 6 36 4 60-10M31 148c30-15 51-18 72-12 21 6 36 5 53-4"
          stroke="currentColor"
          strokeOpacity=".12"
          strokeWidth="1.2"
        />
        <circle cx="142" cy="38" r="2" fill="currentColor" fillOpacity=".45" />
        <circle cx="34" cy="68" r="1.5" fill="currentColor" fillOpacity=".35" />
        <path
          d="M112 24c26 12 39 31 42 57"
          stroke="currentColor"
          strokeOpacity=".16"
          strokeWidth="1"
          strokeDasharray="3 5"
        />
        {visual.variant === "institution" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="m47 75 43-27 43 27H47Z"
              fill="currentColor"
              fillOpacity=".1"
              strokeWidth="2"
            />
            <path
              d="M54 82h72M58 120h64M51 128h78l8 9H43l8-9Z"
              fill="currentColor"
              fillOpacity=".08"
              strokeWidth="1.8"
            />
            <path d="M61 84v34m17-34v34m24-34v34m17-34v34" strokeWidth="3" />
            <path
              d="M86 63h8m-4-4v8"
              className={visual.secondary}
              strokeWidth="1.5"
            />
            <path d="M70 137v5m40-5v5" strokeWidth="2" />
          </g>
        )}
        {visual.variant === "bank" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="m44 77 43-27 43 27H44Z"
              fill="currentColor"
              fillOpacity=".12"
              strokeWidth="2"
            />
            <path
              d="M51 84h72M54 122h66m-73 7h80l8 9H39l8-9Z"
              fill="currentColor"
              fillOpacity=".08"
              strokeWidth="1.8"
            />
            <path d="M60 86v34m18-34v34m18-34v34m18-34v34" strokeWidth="3" />
            <circle
              cx="137"
              cy="103"
              r="13"
              className={visual.secondary}
              strokeWidth="1.8"
            />
            <path
              d="M137 96v14m4-11c-2-3-7-2-7 1 0 5 7 2 7 6s-6 4-8 1"
              className={visual.secondary}
              strokeWidth="1.4"
            />
            <path
              d="m38 67 18-9 12 5 15-12"
              className={visual.secondary}
              strokeWidth="1.5"
            />
          </g>
        )}
        {visual.variant === "rail" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="M47 67c0-7 5-12 12-12h47c7 0 12 5 12 12v53H47V67Z"
              fill="currentColor"
              fillOpacity=".12"
              strokeWidth="2"
            />
            <path
              d="M54 72h57v26H54z"
              fill="currentColor"
              fillOpacity=".1"
              strokeWidth="1.6"
            />
            <path
              d="M63 77v15m18-15v15m18-15v15"
              className={visual.secondary}
              strokeWidth="2"
            />
            <path d="M47 105h71m-67 15-8 12m63-12 10 12" strokeWidth="2" />
            <circle cx="64" cy="120" r="7" fill="#111827" strokeWidth="2" />
            <circle cx="102" cy="120" r="7" fill="#111827" strokeWidth="2" />
            <path
              d="m54 143 24-10m-9 16 22-12m-5 14 23-10"
              className={visual.secondary}
              strokeOpacity=".7"
              strokeWidth="2"
            />
          </g>
        )}
        {visual.variant === "defence" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="M96 51c18 0 31 13 31 31v35H65V82c0-18 13-31 31-31Z"
              fill="currentColor"
              fillOpacity=".1"
              strokeWidth="2"
            />
            <path
              d="M65 89c10-9 20-13 31-13s21 4 31 13M77 81c0-10 8-18 19-18s19 8 19 18"
              strokeWidth="2"
            />
            <circle
              cx="96"
              cy="91"
              r="11"
              fill="currentColor"
              fillOpacity=".14"
              strokeWidth="1.6"
            />
            <path
              d="M77 123c4-13 11-19 19-19s15 6 19 19l7 16H70l7-16Z"
              fill="currentColor"
              fillOpacity=".12"
              strokeWidth="2"
            />
            <path
              d="M47 53v73"
              className={visual.secondary}
              strokeWidth="1.8"
            />
            <path d="M49 56h27v7H49z" fill="#fb923c" stroke="none" />
            <path d="M49 63h27v7H49z" fill="#f8fafc" stroke="none" />
            <path d="M49 70h27v7H49z" fill="#34d399" stroke="none" />
            <circle cx="62.5" cy="66.5" r="2" fill="#2563eb" stroke="none" />
            <path
              d="M59 140h74m-66 6h58"
              strokeOpacity=".5"
              strokeWidth="1.5"
            />
          </g>
        )}
        {visual.variant === "state" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="m45 74 43-25 43 25H45Z"
              fill="currentColor"
              fillOpacity=".12"
              strokeWidth="2"
            />
            <path
              d="M53 82h70M55 121h66m-74 8h82l8 9H39l8-9Z"
              fill="currentColor"
              fillOpacity=".08"
              strokeWidth="1.8"
            />
            <path d="M62 84v34m18-34v34m18-34v34m18-34v34" strokeWidth="3" />
            <path
              d="M88 64v9m-4-4h8"
              className={visual.secondary}
              strokeWidth="1.6"
            />
            <circle
              cx="139"
              cy="71"
              r="10"
              className={visual.secondary}
              strokeWidth="1.6"
            />
            <path
              d="M139 66v10m3-8c-2-2-6-1-6 1 0 3 6 1 6 4s-5 3-7 1"
              className={visual.secondary}
              strokeWidth="1.2"
            />
          </g>
        )}
        {visual.variant === "teaching" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="M42 84c18-8 34-7 49 2v48c-15-9-31-10-49-2V84Zm98 0c-18-8-34-7-49 2v48c15-9 31-10 49-2V84Z"
              fill="currentColor"
              fillOpacity=".1"
              strokeWidth="2"
            />
            <path
              d="M51 95c12-4 22-3 32 2m-32 8c12-4 22-3 32 2m-32 8c12-4 22-3 32 2m49-22c-12-4-22-3-32 2m32 8c-12-4-22-3-32 2m32 8c-12-4-22-3-32 2"
              strokeOpacity=".7"
              strokeWidth="1.5"
            />
            <path
              d="m68 65 24-13 24 13-24 13-24-13Zm24 13v11m-14-20v9c8 7 20 7 28 0v-9"
              className={visual.secondary}
              strokeWidth="1.8"
            />
            <path d="M88 135v8m-13 4h27" strokeWidth="2" />
          </g>
        )}
        {visual.variant === "regulatory" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="M91 54v71m-25 0h50m-25-71-32 14m32-14 32 14"
              strokeWidth="2.2"
            />
            <path
              d="M55 69h72m-72 0-12 25h24L55 69Zm72 0-12 25h24l-12-25Z"
              fill="currentColor"
              fillOpacity=".1"
              strokeWidth="1.8"
            />
            <path
              d="M81 125c0-7 4-11 10-11s10 4 10 11v17H81v-17Z"
              fill="currentColor"
              fillOpacity=".14"
              strokeWidth="1.8"
            />
            <path
              d="m91 118 4 5-4 5-4-5 4-5Z"
              className={visual.secondary}
              strokeWidth="1.4"
            />
            <path d="M91 48v6" strokeWidth="3" />
          </g>
        )}
        {visual.variant === "engineering" && (
          <g stroke="currentColor" strokeLinejoin="round">
            <path
              d="M46 59h84v76H46z"
              fill="currentColor"
              fillOpacity=".06"
              strokeOpacity=".3"
              strokeWidth="1.5"
            />
            <path
              d="M60 59v76m14-76v76m14-76v76m14-76v76m14-76v76M46 74h84M46 89h84M46 104h84M46 119h84"
              strokeOpacity=".12"
              strokeWidth="1"
            />
            <circle cx="102" cy="94" r="19" fill="#0b1220" strokeWidth="2" />
            <circle
              cx="102"
              cy="94"
              r="8"
              className={visual.secondary}
              strokeWidth="2"
            />
            <path
              d="M102 68v8m0 36v8m-26-26h8m36 0h8m-44-18 6 6m25 25 6 6m0-37-6 6m-25 25-6 6"
              strokeWidth="3"
            />
            <path
              d="M54 72h13m-13 8h8"
              className={visual.secondary}
              strokeWidth="1.5"
            />
          </g>
        )}
      </svg>
      <div className="absolute inset-0 bg-gradient-to-l from-[#081226]/10 via-transparent to-[#081226]/80" />
    </div>
  );
}

type CatalogViewMode = "groups" | "all";

function resolveStateLevelSingleState(exam: CatalogExam): string | null {
  const examTreeSlugs = new Set<string>();
  const collect = (node: CatalogExam) => {
    examTreeSlugs.add(node.slug);
    for (const child of node.children) {
      collect(child);
    }
  };
  collect(exam);

  const matchingStates = Object.entries(STATE_LEVEL_EXAMS_BY_STATE)
    .filter(([, allowedSlugs]) =>
      allowedSlugs.some((slug) => examTreeSlugs.has(slug)),
    )
    .map(([stateSlug]) => stateSlug);

  return matchingStates.length === 1 ? matchingStates[0] : null;
}

function resolveAllExamsCardHref(
  group: CatalogGroup,
  exam: CatalogExam,
): { href: string; usesGroupFallback: boolean } {
  if (group.slug !== "state-level-exams") {
    return {
      href: `/exams/catalog/${group.slug}/${exam.slug}`,
      usesGroupFallback: false,
    };
  }
  const singleState = resolveStateLevelSingleState(exam);
  if (singleState) {
    return {
      href: `/exams/catalog/${group.slug}/${exam.slug}?state=${encodeURIComponent(singleState)}`,
      usesGroupFallback: false,
    };
  }
  return {
    href: `/exams/catalog/${group.slug}`,
    usesGroupFallback: true,
  };
}

function buildGroupFlipPreview(group: CatalogGroup): ExamFlipPreviewPayload {
  const sortedExams = sortByDisplayOrder(group.exams);
  return {
    backLabel: "Back to catalogue",
    eyebrow: "EXAM-WISE CATALOGUE",
    title: group.name,
    description:
      group.description ??
      "Select an exam group to explore published mock tests, previous-year papers and expected tests.",
    directorySubtitle: "Choose an exam to browse its categories.",
    sectionEyebrow: "AVAILABLE EXAMS",
    sectionTitle: "Choose an exam to continue",
    sectionDescription:
      "Select an exam to browse its preparation categories.",
    gridVariant: "exams",
    isStateSelector: group.slug === "state-level-exams",
    cards: sortedExams.map(
      (exam): ExamFlipPreviewCardItem => ({
        id: exam.id,
        eyebrow: "EXAM",
        title: exam.name,
        description:
          exam.description || "Browse the available preparation categories.",
        ctaLabel: "View categories",
        iconVariant: "exam",
        accentTone: "violet",
      }),
    ),
  };
}

const HomeExamGroupCard = memo(function HomeExamGroupCard({
  group,
  index,
}: {
  group: CatalogGroup;
  index: number;
}) {
  return (
    <ExamFlipLink
      href={`/exams/catalog/${group.slug}`}
      prefetch={true}
      shared
      tactile="control"
      flipCardId={`group:${group.slug}`}
      flipPreview={buildGroupFlipPreview(group)}
      data-home-card-tilt={index % 2 === 0 ? "1" : "-1"}
      className="home-exam-card group relative isolate flex min-h-[220px] min-w-0 gap-3 overflow-hidden rounded-3xl border border-white/[0.09] bg-gradient-to-br from-[#101d33] via-[#0b1629] to-[#081224] p-5 shadow-[0_16px_44px_rgba(0,0,0,0.2)] transition duration-500 hover:-translate-y-3 hover:border-cyan-200/25 hover:shadow-[0_20px_56px_rgba(4,20,45,0.55)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 motion-reduce:hover:translate-none motion-reduce:duration-0 motion-reduce:transition-none sm:p-6"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100 motion-reduce:duration-0 motion-reduce:transition-none"
        style={{
          background:
            "radial-gradient(ellipse at 82% 78%, rgba(56, 189, 248, .08), transparent 58%)",
        }}
      />
      <div className="relative z-10 flex min-w-0 w-[62%] flex-col items-start">
        <span className="inline-flex rounded-full border border-cyan-200/15 bg-cyan-200/[0.07] px-2.5 py-1 text-[10px] font-bold tracking-[0.16em] text-cyan-100/90">
          EXAM GROUP
        </span>
        <h2 className="mt-4 break-words text-xl font-bold leading-tight tracking-tight text-white sm:text-2xl">
          {group.name}
        </h2>
        <p className="mt-2 text-sm leading-5 text-slate-400">
          {group.description || `${group.exams.length} available exams`}
        </p>
        <span className="mt-auto inline-flex items-center pt-5 text-sm font-semibold text-cyan-200 transition-colors group-hover:text-cyan-100">
          Explore exams{" "}
          <span
            aria-hidden="true"
            className="ml-2 transition-transform group-hover:translate-x-1 motion-reduce:group-hover:translate-x-0 motion-reduce:duration-0 motion-reduce:transition-none"
          >
            →
          </span>
        </span>
      </div>
      <div className="relative z-0 flex min-w-0 w-[38%] items-stretch">
        <GroupCardVisual slug={group.slug} />
      </div>
    </ExamFlipLink>
  );
});

function getLeafExamSearchResults(groups: CatalogGroup[]): ExamSearchResult[] {
  const results: ExamSearchResult[] = [];

  function visit(
    group: CatalogGroup,
    exams: CatalogExam[],
    ancestors: CatalogExam[],
  ) {
    for (const exam of sortByDisplayOrder(exams)) {
      const path = [...ancestors, exam];
      if (exam.children.length > 0) {
        visit(group, exam.children, path);
        continue;
      }

      const context = [group.name, ...ancestors.map((item) => item.name)].join(
        " · ",
      );
      results.push({
        key: `${group.id}:${path.map((item) => item.id).join(":")}`,
        name: exam.name,
        context,
        href: `/exams/catalog/${group.slug}/${path
          .map((item) => item.slug)
          .join("/")}`,
        searchText: normalizeExamSearchText(
          [
            exam.name,
            exam.slug,
            context,
            ...path.map((item) => item.slug),
          ].join(" "),
        ),
      });
    }
  }

  for (const group of groups) {
    visit(group, group.exams, []);
  }

  return results;
}

function CatalogLoading({
  count = 6,
  asGridItems = false,
  testCards = false,
}: {
  count?: number;
  asGridItems?: boolean;
  testCards?: boolean;
}) {
  if (!testCards) {
    return (
      <ExamsCatalogGridShell count={count} asGridItems={asGridItems} />
    );
  }

  const cards = Array.from({ length: count }, (_, index) => (
    <article
      key={index}
      className={`${testCardShellClassName} border-white/10 bg-white/[0.035]`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="h-6 w-36 rounded bg-white/[0.08]" />
          <span className="h-6 w-20 rounded-full bg-white/[0.08]" />
        </div>
        <span className="h-6 w-24 shrink-0 rounded-full bg-white/[0.08]" />
      </div>
      <div className="mt-2 h-4 w-2/3 rounded bg-white/[0.05]" />
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1">
        <span className="h-4 w-20 rounded bg-white/[0.05]" />
        <span className="h-4 w-16 rounded bg-white/[0.05]" />
        <span className="h-4 w-24 rounded bg-white/[0.05]" />
        <span className="h-4 w-20 rounded bg-white/[0.05]" />
        <span className="h-4 w-28 rounded bg-white/[0.05]" />
      </div>
      <div className="mt-5 h-11 w-full rounded-xl bg-white/[0.07]" />
    </article>
  ));

  if (asGridItems) {
    return (
      <>
        {cards}
        <span className="sr-only">Loading mock tests…</span>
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

function CatalogLoadError({
  message,
  onRetry,
  retrying,
}: {
  message: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <div
      role="alert"
      className="rounded-3xl border border-rose-300/15 bg-rose-400/[0.06] p-6 text-sm text-rose-100 sm:col-span-2 lg:col-span-3"
    >
      <p className="font-semibold">Couldn’t load exams</p>
      <p className="mt-1 text-rose-100/75">{message}</p>
      <TactileButton
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className="mt-4 inline-flex min-h-10 items-center rounded-xl border border-rose-200/20 bg-rose-200/10 px-4 font-semibold transition hover:bg-rose-200/15 disabled:cursor-wait disabled:opacity-60"
      >
        {retrying ? "Retrying…" : "Retry"}
      </TactileButton>
    </div>
  );
}

/** Builds instant in-memory directory preview payload for an exam node FLIP morph. */
function buildExamNodeFlipPreview(
  node: CatalogExam,
  selectedGroup: CatalogGroup | undefined,
  isStateLevelCatalog: boolean,
): ExamFlipPreviewPayload {
  const nodeCategories = sortByDisplayOrder(node.categories);
  const nodeChildren = sortByDisplayOrder(node.children);
  const hasChildren = nodeChildren.length > 0;

  return {
    backLabel: "Back to exams",
    eyebrow: "EXAM-WISE CATALOGUE",
    title: node.name,
    description:
      node.description ??
      selectedGroup?.description ??
      "Select an exam group to explore published mock tests, previous-year papers and expected tests.",
    directorySubtitle: hasChildren
      ? "Choose an exam path to continue."
      : "Choose a preparation category to continue.",
    sectionEyebrow: hasChildren ? "EXAM PATHS" : "PREPARATION CATEGORIES",
    sectionTitle: hasChildren
      ? "Explore exam paths"
      : "Choose how you want to prepare",
    sectionDescription: hasChildren
      ? "Choose an exam path to continue to its preparation categories."
      : "Select a category to view its available tests and papers.",
    gridVariant: hasChildren ? "paths" : "categories",
    cards: hasChildren
      ? nodeChildren.map(
          (child): ExamFlipPreviewCardItem => ({
            id: child.id,
            eyebrow:
              isStateLevelCatalog && child.children.length === 0
                ? "ACTUAL EXAM"
                : "EXAM FAMILY",
            title: child.name,
            description:
              child.description || "Browse the available exams in this family.",
            ctaLabel:
              child.children.length > 0 ? "Explore exams" : "View categories",
            accentTone: "violet",
          }),
        )
      : nodeCategories.map(
          (cat): ExamFlipPreviewCardItem => ({
            id: cat.code,
            eyebrow: "CONTENT CATEGORY",
            title: displayCategoryName(cat),
            description: getExamSectionDescription(cat),
            ctaLabel: getExamSectionCtaLabel(cat.code),
            iconVariant: getCategoryIcon(cat.code),
            accentTone: "cyan",
          }),
        ),
  };
}

function StateCatalogQuerySync({
  onState,
}: {
  onState: (state: string) => void;
}) {
  const searchParams = useSearchParams();
  const stateValue = searchParams.get("state") ?? "";

  useEffect(() => {
    onState(stateValue);
  }, [onState, stateValue]);

  return null;
}

const subscribeCatalogCacheNoop = () => () => {};
const getCatalogHydratedServerSnapshot = () => false;

export default function ExamCatalog({
  groupSlug,
  pathSegments = [],
  stateFilter,
}: Props) {
  const router = useRouter();
  const { prefetchAllowed, prefetchRoute } = useNavigationMotion();
  const flipMorph = useOptionalExamCardFlipMorph();
  const { openPalette, preloadSearchData } = useGlobalCommandPalette();
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const [liveCatalog, setCatalog] = useState<ExamCatalogData | null>(null);
  const [liveLoading, setLoading] = useState(true);
  const clientCatalogHydrated = useSyncExternalStore(
    subscribeCatalogCacheNoop,
    isAppClientHydrated,
    getCatalogHydratedServerSnapshot,
  );
  const cachedHydratedCatalog = useMemo(
    () =>
      clientCatalogHydrated ? parseCatalog(getCachedPublicExamCatalog()) : null,
    [clientCatalogHydrated],
  );
  const catalog = liveCatalog ?? cachedHydratedCatalog;
  const loading =
    liveCatalog === null && cachedHydratedCatalog === null ? liveLoading : false;
  const [error, setError] = useState("");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [testsAttempt, setTestsAttempt] = useState(0);
  const [testCatalog, setTestCatalog] = useState<TestCatalogState | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSearchResult, setActiveSearchResult] = useState(0);
  const [clientStateQuery, setClientStateQuery] = useState("");
  const [catalogViewMode, setCatalogViewMode] =
    useState<CatalogViewMode>("all");
  const [expandedAllExamGroups, setExpandedAllExamGroups] = useState<
    Record<string, boolean>
  >({});
  const requestedState = stateFilter ?? clientStateQuery;
  const selectedState = isStateLevelState(requestedState) ? requestedState : "";

  const isStateLevelCatalog = groupSlug === "state-level-exams";

  const parsedPath = isStateLevelCatalog && !selectedState ? [] : pathSegments;
  const groups = useMemo(
    () => sortByDisplayOrder(catalog?.groups ?? []),
    [catalog],
  );

  useEffect(() => {
    if (groupSlug || !prefetchAllowed || groups.length === 0) return;
    for (const group of groups) {
      prefetchRoute(`/exams/catalog/${group.slug}`, true);
    }
  }, [groupSlug, groups, prefetchAllowed, prefetchRoute]);

  const selectedGroup = groups.find((group) => group.slug === groupSlug);

  useEffect(() => {
    if (!groupSlug || parsedPath.length > 0 || !prefetchAllowed || !selectedGroup) {
      return;
    }
    for (const exam of sortByDisplayOrder(selectedGroup.exams).slice(0, 12)) {
      prefetchRoute(`/exams/catalog/${groupSlug}/${exam.slug}`, true);
    }
  }, [groupSlug, parsedPath.length, prefetchAllowed, prefetchRoute, selectedGroup]);
  const groupExams =
    isStateLevelCatalog && isStateLevelState(selectedState)
      ? filterStateLevelExams(selectedGroup?.exams ?? [], selectedState)
      : isStateLevelCatalog
        ? []
        : (selectedGroup?.exams ?? []);
  let exams = sortByDisplayOrder(groupExams);
  const selectedExams: CatalogExam[] = [];
  let invalidPath = false;
  let sectionSlug: string | undefined;
  for (const [index, segment] of parsedPath.entries()) {
    const exam = exams.find((item) => item.slug === segment);
    if (exam) {
      selectedExams.push(exam);
      exams = sortByDisplayOrder(exam.children);
      continue;
    }

    const currentExam = selectedExams.at(-1);
    const categoryExists =
      index === parsedPath.length - 1 &&
      currentExam?.children.length === 0 &&
      currentExam.categories.some((category) => category.code === segment);
    if (categoryExists) {
      sectionSlug = segment;
    } else {
      invalidPath = true;
    }
    break;
  }
  const selectedExam = selectedExams.at(-1);
  const categories = sortByDisplayOrder(selectedExam?.categories ?? []);
  const selectedSection = categories.find(
    (category) => category.code === sectionSlug,
  );
  const leafExamResults = useMemo(
    () => getLeafExamSearchResults(groups),
    [groups],
  );
  const matchingExams = useMemo(() => {
    const query = normalizeExamSearchText(searchQuery.trim());
    if (!query) return [];
    return leafExamResults
      .filter((result) => result.searchText.includes(query))
      .slice(0, 8);
  }, [leafExamResults, searchQuery]);
  const testKey =
    selectedExam && selectedSection
      ? `${selectedExam.slug}:${selectedSection.code}`
      : null;

  function stateCatalogPath(path: string) {
    return isStateLevelCatalog && isStateLevelState(selectedState)
      ? `${path}?state=${encodeURIComponent(selectedState)}`
      : path;
  }

  function handleStateChange(state: string) {
    const nextState = isStateLevelState(state) ? state : "";
    router.push(
      nextState
        ? `/exams/catalog/${groupSlug}?state=${encodeURIComponent(nextState)}`
        : `/exams/catalog/${groupSlug}`,
    );
  }

  useEffect(() => {
    if (!searchOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !searchContainerRef.current?.contains(event.target)
      ) {
        setSearchOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [searchOpen]);

  useEffect(() => {
    let active = true;

    async function loadCatalog() {
      setError("");
      const cachedResponse = getCachedPublicExamCatalog();
      const cachedCatalog = parseCatalog(cachedResponse);
      if (cachedCatalog) {
        setCatalog(cachedCatalog);
        setLoading(false);
        try {
          const fresh = parseCatalog(await loadPublicExamCatalog(true));
          if (active && fresh) setCatalog(fresh);
        } catch {
          // Keep cached catalog cleanly when offline or background refresh fails.
        }
        return;
      }
      if (cachedResponse !== null) {
        invalidatePublicExamCatalogCache();
      }
      setLoading(true);

      try {
        const parsed = parseCatalog(await loadPublicExamCatalog());
        if (!parsed) {
          invalidatePublicExamCatalogCache();
          throw new Error(
            "The exam catalogue returned an unexpected response.",
          );
        }
        if (active) setCatalog(parsed);
      } catch (loadError) {
        console.error("Failed to load public exam catalogue:", loadError);
        if (active) {
          setError(
            loadError instanceof Error &&
              (loadError.name === "AbortError" ||
                loadError.name === "TimeoutError")
              ? "The catalogue request timed out. Please check your connection and try again."
              : "The catalogue couldn’t be loaded. Please check your connection and try again.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadCatalog();
    return () => {
      active = false;
    };
  }, [catalogAttempt]);

  useEffect(() => {
    const handleMembershipChanged = () => {
      testCatalogMemoryCache.clear();
    };
    window.addEventListener(MEMBERSHIP_UPDATED_EVENT, handleMembershipChanged);
    return () => {
      window.removeEventListener(
        MEMBERSHIP_UPDATED_EVENT,
        handleMembershipChanged,
      );
    };
  }, []);

  useEffect(() => {
    if (!testKey) return;
    const [currentExamSlug, currentSectionSlug] = testKey.split(":");
    const cached = testCatalogMemoryCache.get(testKey);
    if (
      testsAttempt === 0 &&
      cached &&
      Date.now() - cached.cachedAt <= TEST_CATALOG_CACHE_MS
    ) {
      const timerId = window.setTimeout(() => {
        setTestCatalog({
          key: testKey,
          tests: cached.tests,
          error: "",
        });
      }, 0);
      return () => window.clearTimeout(timerId);
    }

    const controller = new AbortController();
    let active = true;
    async function loadTests() {
      try {
        const response = await resilientFetch(
          `/api/tests/${encodeURIComponent(currentExamSlug)}?category=${encodeURIComponent(currentSectionSlug)}&includePremiumAccess=true`,
          {
            signal: controller.signal,
            timeoutMs: 15_000,
            retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
          },
        );
        if (!response.ok) {
          throw new Error(
            `Test catalogue request failed (${response.status}).`,
          );
        }
        const parsed = parseTests(await response.json());
        if (!parsed) {
          throw new Error(
            "The test catalogue returned an unexpected response.",
          );
        }
        const sorted = sortByDisplayOrder(parsed);
        testCatalogMemoryCache.set(`${currentExamSlug}:${currentSectionSlug}`, {
          tests: sorted,
          cachedAt: Date.now(),
        });
        if (active && !controller.signal.aborted) {
          setTestCatalog({
            key: `${currentExamSlug}:${currentSectionSlug}`,
            tests: sorted,
            error: "",
          });
        }
      } catch (loadError) {
        if (controller.signal.aborted || isAbortError(loadError)) return;
        console.error(
          `Failed to load tests for ${currentExamSlug}:`,
          loadError,
        );
        if (active) {
          setTestCatalog({
            key: `${currentExamSlug}:${currentSectionSlug}`,
            tests: [],
            error: formatNetworkErrorMessage(
              loadError,
              "Tests could not be loaded. Please try again.",
            ),
          });
        }
      }
    }

    void loadTests();
    return () => {
      active = false;
      controller.abort();
    };
  }, [testKey, testsAttempt]);

  const testsLoading = testKey !== null && testCatalog?.key !== testKey;
  const testsError = testCatalog?.key === testKey ? testCatalog.error : "";
  const tests = testCatalog?.key === testKey ? testCatalog.tests : [];

  const examTests = tests;
  const sectionTests = tests.filter(
    (test) => test.content_category === selectedSection?.code,
  );
  const showExamSearch = !groupSlug && parsedPath.length === 0;

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setSearchOpen(false);
      return;
    }
    if (event.key === "Enter" && searchOpen) {
      const selected = matchingExams[activeSearchResult];
      if (selected) {
        event.preventDefault();
        setSearchOpen(false);
        router.push(selected.href);
      }
      return;
    }
    if (!searchOpen || matchingExams.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveSearchResult((index) =>
        index >= matchingExams.length - 1 ? 0 : index + 1,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveSearchResult((index) =>
        index <= 0 ? matchingExams.length - 1 : index - 1,
      );
    }
  }

  function handleSearchSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = matchingExams[activeSearchResult];
    if (selected) {
      setSearchOpen(false);
      router.push(selected.href);
    }
  }

  if (
    !loading &&
    !error &&
    catalog &&
    ((groupSlug && !selectedGroup) ||
      invalidPath ||
      (parsedPath.length > 0 && !selectedExam))
  ) {
    return <CatalogNotFound />;
  }

  const basePath = groupSlug ? `/exams/catalog/${groupSlug}` : "/exams/catalog";
  const examPath = selectedExam
    ? `${basePath}/${selectedExams.map((exam) => exam.slug).join("/")}`
    : basePath;
  const backPath = sectionSlug
    ? examPath
    : selectedExams.length > 1
      ? `${basePath}/${selectedExams
          .slice(0, -1)
          .map((exam) => exam.slug)
          .join("/")}`
      : selectedExam
        ? basePath
        : groupSlug
          ? "/exams/catalog"
          : "/";
  const catalogueBackPath = stateCatalogPath(backPath);
  const isCatalogueContextPage =
    Boolean(groupSlug && parsedPath.length === 0) ||
    Boolean(selectedExam && !sectionSlug);

  return (
    <div
      className="mx-auto w-full max-w-7xl"
      data-exam-catalog-content-ready={
        !loading && (Boolean(catalog) || Boolean(error)) ? "true" : undefined
      }
    >
      {isStateLevelCatalog && stateFilter === undefined && (
        <Suspense fallback={null}>
          <StateCatalogQuerySync onState={setClientStateQuery} />
        </Suspense>
      )}
      <div
        className={`mb-6 ${
          isCatalogueContextPage
            ? "relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0a1426] p-5 shadow-[0_18px_48px_rgba(0,0,0,0.16)] sm:p-7 lg:p-8"
            : showExamSearch
              ? "mb-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between lg:gap-6"
              : ""
        }`}
      >
        {isCatalogueContextPage && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 opacity-70"
              style={{
                background:
                  "radial-gradient(ellipse at 86% 8%, rgba(34, 211, 238, .10), transparent 38%), linear-gradient(115deg, rgba(15, 23, 42, .15), transparent 62%)",
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 opacity-[0.12] [background-image:linear-gradient(rgba(148,163,184,0.18)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.18)_1px,transparent_1px)] [background-size:34px_34px] [mask-image:linear-gradient(90deg,transparent,black)]"
            />
          </>
        )}
        <div
          className={`${
            showExamSearch
              ? "min-w-0 flex-1"
              : isCatalogueContextPage
                ? "relative z-10 flex min-w-0 items-center justify-between gap-6"
                : ""
          }`}
        >
          <div className={isCatalogueContextPage ? "min-w-0 flex-1" : ""}>
            <Link
              href={catalogueBackPath}
              onClick={() => flipMorph?.notifyBackNavigation(catalogueBackPath)}
              className="text-sm font-semibold text-cyan-200 transition hover:text-cyan-100"
            >
              ←{" "}
              {sectionSlug
                ? "Back to categories"
                : selectedExams.length > 1
                  ? "Back to exams"
                  : selectedExam
                    ? "Back to exams"
                    : groupSlug
                      ? "Back to catalogue"
                      : "Home"}
            </Link>
            <p className="mt-5 text-[10px] font-bold tracking-[0.24em] text-cyan-300">
              EXAM-WISE CATALOGUE
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight text-white sm:text-4xl">
              {selectedSection
                ? displayCategoryName(selectedSection)
                : (selectedExam?.name ??
                  selectedGroup?.name ??
                  "Choose your exam")}
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
              {selectedSection?.description ??
                selectedExam?.description ??
                selectedGroup?.description ??
                "Select an exam group to explore published mock tests, previous-year papers and expected tests."}
            </p>
          </div>
          {isCatalogueContextPage && (
            <div className="hidden w-56 shrink-0 items-center gap-4 rounded-2xl border border-white/[0.07] bg-slate-950/25 p-4 sm:flex">
              <span
                aria-hidden="true"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.06] text-cyan-200"
              >
                <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6">
                  <path
                    d="M5 6.5h5.5v5.5H5zM13.5 12h5.5v5.5h-5.5zM10.5 9.25h3m-1.5 0V12"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx="18"
                    cy="6"
                    r="2"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M10.5 15h3"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block text-[10px] font-bold tracking-[0.16em] text-cyan-200">
                  EXAM DIRECTORY
                </span>
                <span className="mt-1 block text-xs leading-5 text-slate-400">
                  {selectedExam
                    ? selectedExam.children.length > 0
                      ? "Choose an exam path to continue."
                      : "Choose a preparation category to continue."
                    : "Choose an exam to browse its categories."}
                </span>
              </span>
            </div>
          )}
        </div>

        {showExamSearch && (
          <div className="flex w-full shrink-0 flex-col gap-3 sm:flex-row sm:items-center lg:w-auto lg:justify-end">
            <div
              role="group"
              aria-label="Catalogue view"
              className="exam-catalog-segmented-toggle inline-flex shrink-0 items-center self-start rounded-2xl border border-white/10 bg-slate-950/60 p-1 sm:self-auto"
            >
              {(
                [
                  { id: "groups", label: "Groups" },
                  { id: "all", label: "All Exams" },
                ] as const
              ).map((option) => {
                const isSelected = catalogViewMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isSelected}
                    data-catalog-view-tab={option.id}
                    onClick={() => setCatalogViewMode(option.id)}
                    className={`exam-catalog-segmented-btn relative inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 ${
                      isSelected
                        ? "exam-catalog-segmented-btn-active text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="exam-catalog-view-pill"
                        transition={spatialSpring}
                        aria-hidden="true"
                        className="exam-catalog-segmented-pill absolute inset-0 rounded-xl bg-cyan-300 shadow-sm"
                      />
                    )}
                    <span className="relative z-10">{option.label}</span>
                  </button>
                );
              })}
            </div>
            <div
              ref={searchContainerRef}
              className="relative w-full min-w-0 sm:max-w-xs lg:w-[min(100%,22rem)]"
            >
              <label htmlFor="exam-catalog-search" className="sr-only">
                Search your exam
              </label>
              <form onSubmit={handleSearchSubmit}>
              <motion.div
                layoutId={COMMAND_SEARCH_LAYOUT_ID}
                transition={{ layout: paletteMorphSpring }}
                data-command-search-origin
                className="relative"
                onPointerEnter={preloadSearchData}
                onFocusCapture={preloadSearchData}
                onClick={(event) => {
                  setSearchOpen(false);
                  openPalette(event.currentTarget);
                }}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-cyan-200/70"
                >
                  <circle
                    cx="10.8"
                    cy="10.8"
                    r="6.8"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path
                    d="m16 16 4.2 4.2"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
                <input
                  id="exam-catalog-search"
                  type="text"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={
                    searchOpen &&
                    !loading &&
                    Boolean(catalog) &&
                    searchQuery.trim().length > 0
                  }
                  aria-controls="exam-catalog-search-results"
                  aria-activedescendant={
                    searchOpen && matchingExams[activeSearchResult]
                      ? `exam-search-result-${matchingExams[activeSearchResult].key}`
                      : undefined
                  }
                  autoComplete="off"
                  placeholder="Search your exam..."
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    setActiveSearchResult(0);
                    setSearchOpen(true);
                  }}
                  onKeyDownCapture={handleSearchKeyDown}
                  className="min-h-12 w-full rounded-2xl border border-white/10 bg-slate-950/60 py-3 pl-12 pr-4 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-cyan-300/40 focus:ring-2 focus:ring-cyan-400/10"
                />
              </motion.div>
              <button
                type="submit"
                tabIndex={-1}
                aria-hidden="true"
                className="sr-only"
              >
                Open selected exam
              </button>
            </form>
            <MotionPresence
              present={
                searchOpen &&
                !loading &&
                !error &&
                Boolean(catalog) &&
                searchQuery.trim().length > 0
              }
            >
              {searchOpen &&
                !loading &&
                !error &&
                catalog &&
                searchQuery.trim().length > 0 && (
                  <div
                    id="exam-catalog-search-results"
                    role="listbox"
                    aria-label="Matching exams"
                    className="absolute inset-x-0 top-full z-30 mt-2 max-h-80 overflow-y-auto rounded-2xl border border-white/10 bg-slate-950/95 p-2 shadow-2xl shadow-black/40 backdrop-blur-xl"
                  >
                  {matchingExams.length > 0 ? (
                    matchingExams.map((result, index) => (
                      <Link
                        id={`exam-search-result-${result.key}`}
                        key={result.key}
                        href={result.href}
                        role="option"
                        aria-selected={index === activeSearchResult}
                        onMouseEnter={() => setActiveSearchResult(index)}
                        onClick={() => setSearchOpen(false)}
                        className={`block rounded-xl px-4 py-3 transition ${
                          index === activeSearchResult
                            ? "bg-cyan-400/10"
                            : "hover:bg-white/[0.05]"
                        }`}
                      >
                        <span className="block text-sm font-bold text-white">
                          {result.name}
                        </span>
                        <span className="mt-1 block text-xs text-slate-400">
                          {result.context}
                        </span>
                      </Link>
                    ))
                  ) : (
                    <p className="px-4 py-3 text-sm text-slate-400">
                      No exams found
                    </p>
                  )}
                  </div>
                )}
            </MotionPresence>
            </div>
          </div>
        )}
      </div>

      {isStateLevelCatalog && (
        <section className="mb-6 rounded-3xl border border-amber-200/15 bg-amber-200/[0.04] p-5 sm:p-6">
          <label
            htmlFor="state-level-exam-state"
            className="block text-sm font-bold text-amber-100"
          >
            Select your state
          </label>
          <select
            id="state-level-exam-state"
            value={selectedState}
            onChange={(event) => handleStateChange(event.target.value)}
            className="mt-3 min-h-12 w-full max-w-md rounded-xl border border-white/10 bg-[#0b1629] px-4 text-sm text-white outline-none focus-visible:border-amber-200/50 focus-visible:ring-2 focus-visible:ring-amber-200/30"
          >
            <option value="">Choose a state</option>
            {STATE_LEVEL_STATES.map((state) => (
              <option key={state.slug} value={state.slug}>
                {state.name}
              </option>
            ))}
          </select>
          <p className="mt-2 text-sm text-slate-400">
            Choose a state to browse its exam families and available exams.
          </p>
        </section>
      )}

      {!groupSlug && (
        <>
          {loading ? (
            <CatalogLoading />
          ) : error || !catalog ? (
            <CatalogLoadError
              message={error}
              onRetry={() => setCatalogAttempt((attempt) => attempt + 1)}
              retrying={loading}
            />
          ) : catalogViewMode === "groups" ? (
            <div
              data-home-exam-grid
              className="motion-stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
              style={{ perspective: "900px" }}
            >
              {groups.map((group, index) => (
                <HomeExamGroupCard key={group.id} group={group} index={index} />
              ))}
            </div>
          ) : (
            <div data-all-exams-view className="space-y-6">
              {groups
                .filter((group) => group.exams.length > 0)
                .map((group) => {
                  const orderedExams = sortByDisplayOrder(group.exams);
                  const hasOverflow = orderedExams.length > 3;
                  const isExpanded = Boolean(expandedAllExamGroups[group.slug]);
                  const initialExams = orderedExams.slice(0, 3);
                  const overflowExams = hasOverflow
                    ? orderedExams.slice(3)
                    : [];
                  const hiddenCount = overflowExams.length;

                  const renderAllExamCard = (
                    exam: CatalogExam,
                    isOverflowReveal = false,
                    overflowIndex = 0,
                  ) => {
                    const isStateGroup = group.slug === "state-level-exams";
                    const { href, usesGroupFallback } = resolveAllExamsCardHref(
                      group,
                      exam,
                    );
                    const previewPayload = usesGroupFallback
                      ? buildGroupFlipPreview(group)
                      : buildExamNodeFlipPreview(exam, group, isStateGroup);

                    return (
                      <ExamFlipLink
                        key={exam.id}
                        href={href}
                        prefetch={true}
                        shared
                        tactile="card"
                        flipCardId={`all-exam:${group.slug}:${exam.slug}`}
                        flipPreview={previewPayload}
                        style={
                          isOverflowReveal
                            ? ({
                                "--reveal-delay": `${Math.min(overflowIndex * 28, 140)}ms`,
                              } as React.CSSProperties)
                            : undefined
                        }
                        className={`group flex min-h-[200px] min-w-0 flex-col rounded-2xl border border-white/[0.09] bg-[#0b1629] p-5 transition-colors hover:border-violet-300/30 hover:bg-[#101d33] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-200 ${
                          isOverflowReveal ? "exam-all-reveal-item" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span
                            className={`text-[10px] font-bold tracking-[0.16em] ${
                              exam.slug === "ssc-cgl-mains"
                                ? "text-cyan-300"
                                : "text-violet-200"
                            }`}
                          >
                            {isStateGroup
                              ? "EXAM FAMILY"
                              : exam.slug === "ssc-cgl" &&
                                  /tier\s*1/i.test(exam.name)
                                ? "TIER 1 • PRELIMS"
                                : exam.slug === "ssc-cgl-mains"
                                  ? "TIER 2 • MAINS"
                                  : "EXAM"}
                          </span>
                          <CatalogCardIcon variant="exam" />
                        </div>
                        <h3 className="mt-3 text-xl font-bold leading-tight text-white sm:text-2xl">
                          {exam.name}
                        </h3>
                        <p className="mt-2 text-sm leading-5 text-slate-400">
                          {exam.description ||
                            (exam.children.length > 0
                              ? "Explore exam paths inside this family."
                              : "Browse the available preparation categories.")}
                        </p>
                        <span className="mt-auto flex items-center justify-between border-t border-white/[0.07] pt-4 text-sm font-semibold text-violet-200 transition-colors group-hover:text-violet-100">
                          {usesGroupFallback
                            ? "Select state"
                            : exam.children.length > 0
                              ? "Explore exams"
                              : "View categories"}
                          <span
                            aria-hidden="true"
                            className="transition-transform group-hover:translate-x-1 motion-reduce:group-hover:translate-x-0 motion-reduce:duration-0 motion-reduce:transition-none"
                          >
                            →
                          </span>
                        </span>
                      </ExamFlipLink>
                    );
                  };

                  return (
                    <section
                      key={group.id}
                      data-all-exams-group={group.slug}
                      className="relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#081224] p-4 sm:p-6 lg:p-7"
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/30 to-transparent"
                      />
                      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4 sm:mb-6 sm:pb-5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <p className="text-[10px] font-bold tracking-[0.18em] text-cyan-200">
                              EXAM GROUP
                            </p>
                            <span className="rounded-full border border-cyan-300/20 bg-cyan-300/10 px-2.5 py-0.5 text-[11px] font-bold text-cyan-200">
                              {orderedExams.length}{" "}
                              {orderedExams.length === 1 ? "exam" : "exams"}
                            </span>
                          </div>
                          <h2 className="mt-1.5 text-lg font-bold text-white sm:text-xl">
                            {group.name}
                          </h2>
                        </div>
                        <ExamFlipLink
                          href={`/exams/catalog/${group.slug}`}
                          prefetch={true}
                          shared
                          tactile="control"
                          flipCardId={`all-group-open:${group.slug}`}
                          flipPreview={buildGroupFlipPreview(group)}
                          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 text-xs font-semibold text-cyan-200 transition hover:border-cyan-300/30 hover:bg-cyan-300/10"
                        >
                          Open Group <span aria-hidden="true">→</span>
                        </ExamFlipLink>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {initialExams.map((exam) => renderAllExamCard(exam))}
                      </div>

                      {hasOverflow && isExpanded && (
                        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                          {overflowExams.map((exam, overflowIndex) =>
                            renderAllExamCard(exam, true, overflowIndex),
                          )}
                        </div>
                      )}

                      {hasOverflow && (
                        <button
                          type="button"
                          data-all-exams-more={
                            !isExpanded ? group.slug : undefined
                          }
                          data-all-exams-less={
                            isExpanded ? group.slug : undefined
                          }
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedAllExamGroups((prev) => ({
                              ...prev,
                              [group.slug]: !isExpanded,
                            }))
                          }
                          className="exam-all-expand-divider group mt-4 flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-xs font-semibold tracking-wide transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
                        >
                          <span
                            aria-hidden="true"
                            className="exam-all-expand-line exam-all-expand-line-left h-px flex-1"
                          />
                          <span className="exam-all-expand-label inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1">
                            <span>
                              {isExpanded
                                ? "Show Less"
                                : `+${hiddenCount} More ${
                                    hiddenCount === 1 ? "Exam" : "Exams"
                                  }`}
                            </span>
                            <span
                              aria-hidden="true"
                              className={`text-[11px] transition-transform duration-200 motion-reduce:transition-none ${
                                isExpanded
                                  ? "rotate-180 group-hover:-translate-y-0.5"
                                  : "group-hover:translate-y-0.5"
                              }`}
                            >
                              ↓
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            className="exam-all-expand-line exam-all-expand-line-right h-px flex-1"
                          />
                        </button>
                      )}
                    </section>
                  );
                })}
            </div>
          )}
        </>
      )}

      {groupSlug &&
        parsedPath.length === 0 &&
        (loading ? (
          <CatalogLoading />
        ) : error || !catalog ? (
          <CatalogLoadError
            message={error}
            onRetry={() => setCatalogAttempt((attempt) => attempt + 1)}
            retrying={loading}
          />
        ) : (
          <>
            {isStateLevelCatalog && !selectedState ? (
              <CatalogEmptyState message="Select a state to view its configured exam families." />
            ) : (
              <section className="relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#081224] p-4 sm:p-6 lg:p-7">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/30 to-transparent"
                />
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.07] pb-4 sm:mb-6 sm:pb-5">
                  <div>
                    <p className="text-[10px] font-bold tracking-[0.18em] text-cyan-200">
                      {isStateLevelCatalog
                        ? "EXAM FAMILIES"
                        : "AVAILABLE EXAMS"}
                    </p>
                    <h2 className="mt-1 text-lg font-bold text-white sm:text-xl">
                      {isStateLevelCatalog
                        ? "Explore exam families"
                        : "Choose an exam to continue"}
                    </h2>
                  </div>
                  <p className="max-w-md text-xs leading-5 text-slate-400 sm:text-sm">
                    {isStateLevelCatalog
                      ? "Browse the configured exam families for your selected state."
                      : "Select an exam to browse its preparation categories."}
                  </p>
                </div>
                <div className="motion-stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {exams.map((exam) => (
                      <ExamFlipLink
                        key={exam.id}
                        href={stateCatalogPath(`${basePath}/${exam.slug}`)}
                        prefetch={true}
                        shared
                        tactile="card"
                        flipCardId={`exam:${groupSlug}:${exam.slug}`}
                        flipPreview={buildExamNodeFlipPreview(
                          exam,
                          selectedGroup,
                          isStateLevelCatalog,
                        )}
                        className="group flex min-h-[200px] flex-col rounded-2xl border border-white/[0.09] bg-[#0b1629] p-5 transition-colors hover:border-violet-300/30 hover:bg-[#101d33] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-200"
                      >
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`text-[10px] font-bold tracking-[0.16em] ${
                            exam.slug === "ssc-cgl-mains"
                              ? "text-cyan-300"
                              : "text-violet-200"
                          }`}
                        >
                          {isStateLevelCatalog
                            ? "EXAM FAMILY"
                            : exam.slug === "ssc-cgl" && /tier\s*1/i.test(exam.name)
                              ? "TIER 1 • PRELIMS"
                              : exam.slug === "ssc-cgl-mains"
                                ? "TIER 2 • MAINS"
                                : "EXAM"}
                        </span>
                        <CatalogCardIcon variant="exam" />
                      </div>
                      <h2 className="mt-3 text-xl font-bold leading-tight text-white sm:text-2xl">
                        {exam.name}
                      </h2>
                      <p className="mt-2 text-sm leading-5 text-slate-400">
                        {exam.description ||
                          "Browse the available preparation categories."}
                      </p>
                      <span className="mt-auto flex items-center justify-between border-t border-white/[0.07] pt-4 text-sm font-semibold text-violet-200 transition-colors group-hover:text-violet-100">
                        {isStateLevelCatalog
                          ? "Explore family"
                          : "View categories"}
                        <span
                          aria-hidden="true"
                          className="transition-transform group-hover:translate-x-1 motion-reduce:group-hover:translate-x-0 motion-reduce:transition-none"
                        >
                          →
                        </span>
                      </span>
                    </ExamFlipLink>
                  ))}
                  {exams.length === 0 && (
                    <CatalogEmptyState
                      message={
                        isStateLevelCatalog
                          ? "No configured exams are available for this state yet."
                          : "No exams are available in this group yet."
                      }
                    />
                  )}
                </div>
              </section>
            )}
          </>
        ))}

      {groupSlug && loading && parsedPath.length > 0 && <CatalogLoading />}

      {groupSlug && error && parsedPath.length > 0 && (
        <CatalogLoadError
          message={error}
          onRetry={() => setCatalogAttempt((attempt) => attempt + 1)}
          retrying={loading}
        />
      )}

      {groupSlug &&
        selectedExam &&
        !sectionSlug &&
        selectedExam.children.length > 0 && (
          <section className="relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#081224] p-4 sm:p-6 lg:p-7">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/30 to-transparent"
            />
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.07] pb-4 sm:mb-6 sm:pb-5">
              <div>
                <p className="text-[10px] font-bold tracking-[0.18em] text-cyan-200">
                  EXAM PATHS
                </p>
                <h2 className="mt-1 text-lg font-bold text-white sm:text-xl">
                  Explore exam paths
                </h2>
              </div>
              <p className="max-w-md text-xs leading-5 text-slate-400 sm:text-sm">
                Choose an exam path to continue to its preparation categories.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {sortByDisplayOrder(selectedExam.children).map((child) => (
                  <ExamFlipLink
                    key={child.id}
                    href={stateCatalogPath(`${examPath}/${child.slug}`)}
                    prefetch={true}
                    shared
                    tactile="card"
                    flipCardId={`path:${examPath}/${child.slug}`}
                    flipPreview={buildExamNodeFlipPreview(
                      child,
                      selectedGroup,
                      isStateLevelCatalog,
                    )}
                    className="group flex min-h-[200px] flex-col rounded-2xl border border-white/[0.09] bg-[#0b1629] p-5 transition-colors hover:border-violet-300/30 hover:bg-[#101d33] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-200"
                  >
                  <span className="text-xs font-bold tracking-widest text-violet-200">
                    {isStateLevelCatalog && child.children.length === 0
                      ? "ACTUAL EXAM"
                      : "EXAM FAMILY"}
                  </span>
                  <h2 className="mt-4 text-2xl font-bold text-white">
                    {child.name}
                  </h2>
                  <p className="mt-2 min-h-10 text-sm leading-6 text-slate-400">
                    {child.description ||
                      "Browse the available exams in this family."}
                  </p>
                  <span className="mt-5 inline-flex text-sm font-semibold text-violet-200">
                    {child.children.length > 0
                      ? "Explore exams"
                      : "View categories"}{" "}
                    <span className="ml-2 transition group-hover:translate-x-1">
                      →
                    </span>
                  </span>
                </ExamFlipLink>
              ))}
            </div>
          </section>
        )}

      {groupSlug &&
        selectedExam &&
        !sectionSlug &&
        selectedExam.children.length === 0 && (
          <section className="relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#081224] p-4 sm:p-6 lg:p-7">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/30 to-transparent"
            />
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.07] pb-4 sm:mb-6 sm:pb-5">
              <div>
                <p className="text-[10px] font-bold tracking-[0.18em] text-cyan-200">
                  PREPARATION CATEGORIES
                </p>
                <h2 className="mt-1 text-lg font-bold text-white sm:text-xl">
                  Choose how you want to prepare
                </h2>
              </div>
              <p className="max-w-md text-xs leading-5 text-slate-400 sm:text-sm">
                Select a category to view its available tests and papers.
              </p>
            </div>
            <div className="motion-stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {categories.map((category, index) => (
                <ExamFlipLink
                  key={category.code}
                  href={getExamSectionHref(
                    examPath,
                    selectedExam.slug,
                    category.code,
                    stateCatalogPath,
                  )}
                  prefetch={true}
                  shared
                  flipCardId={`category:${examPath}/${category.code}`}
                  flipPreview={{
                    backLabel: "Back to categories",
                    eyebrow: "EXAM-WISE CATALOGUE",
                    title: displayCategoryName(category),
                    description: getExamSectionDescription(category),
                    gridVariant: "placeholders",
                    cards: [],
                  }}
                  className="group relative flex min-h-[215px] flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0b1629] p-5 transition-colors hover:border-cyan-300/30 hover:bg-[#101d33] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 sm:p-6"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 right-0 h-28 w-28 rounded-tl-full border-l border-t border-cyan-200/[0.06] bg-gradient-to-tl from-cyan-300/[0.035] to-transparent"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 text-[10px] font-bold tracking-[0.16em] text-cyan-200">
                      <span className="font-mono text-slate-500">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      CONTENT CATEGORY
                    </span>
                    <CatalogCardIcon variant={getCategoryIcon(category.code)} />
                  </div>
                  <h3 className="relative mt-5 text-xl font-bold leading-tight text-white">
                    {displayCategoryName(category)}
                  </h3>
                  <p className="relative mt-2 text-sm leading-6 text-slate-400">
                    {getExamSectionDescription(category)}
                  </p>
                  <span className="relative mt-auto flex items-center justify-between border-t border-white/[0.07] pt-4 text-sm font-semibold text-cyan-200 transition-colors group-hover:text-cyan-100">
                    {getExamSectionCtaLabel(category.code)}
                    <span
                      aria-hidden="true"
                      className="transition-transform group-hover:translate-x-1 motion-reduce:group-hover:translate-x-0 motion-reduce:transition-none"
                    >
                      →
                    </span>
                  </span>
                </ExamFlipLink>
              ))}
              {categories.length === 0 && (
                <CatalogEmptyState message="No categories are available for this exam." />
              )}
            </div>
          </section>
        )}

      {sectionSlug && selectedSection && selectedExam && (
        <div
          aria-busy={testsLoading}
          aria-label={testsLoading ? "Loading mock tests" : undefined}
          className="motion-stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {testsLoading ? (
            <CatalogLoading count={6} asGridItems testCards />
          ) : testsError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-rose-300/15 bg-rose-400/[0.06] p-6 text-sm text-rose-100 sm:col-span-2 lg:col-span-3"
            >
              <span>{testsError}</span>
              <TactileButton
                type="button"
                onClick={() => {
                  setTestCatalog(null);
                  setTestsAttempt((count) => count + 1);
                }}
                className="inline-flex min-h-10 items-center rounded-xl border border-rose-200/25 bg-rose-200/10 px-4 font-semibold text-rose-100 transition hover:bg-rose-200/20"
              >
                Retry
              </TactileButton>
            </div>
          ) : (
            sectionTests.map((test, index) => {
              const routeIdentifier = getTestRouteIdentifier(
                selectedExam.slug,
                test.slug,
                test.title,
                getMockTestPosition(examTests, test.id) ?? index + 1,
              );
              const testPath = `/test/${selectedExam.slug}/${routeIdentifier}/instructions`;
              const metadata = displayMetadata(test, selectedSection.code);
              return (
                <motion.article
                  key={test.id}
                  layoutId={getMockTestLayoutId(selectedExam.slug, test.id)}
                  whileHover={{ y: -3 }}
                  transition={spatialSpring}
                  className={`${testCardShellClassName} ${
                    test.access_type === "premium" &&
                    !test.premium_access_granted
                      ? "border-amber-300/15 bg-amber-300/[0.025]"
                      : "border-white/10 bg-white/[0.035]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-bold leading-6 text-white">
                        {test.title}
                      </h2>
                      <TestDifficultyBadge difficulty={test.difficulty_level} />
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold tracking-wide ${
                        test.access_type === "premium" &&
                        !test.premium_access_granted
                          ? "border-amber-300/20 bg-amber-300/10 text-amber-100"
                          : test.access_type === "premium"
                            ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-100"
                            : "border-emerald-300/20 bg-emerald-300/10 text-emerald-100"
                      }`}
                    >
                      {test.access_type === "premium" ? (
                        test.premium_access_granted ? (
                          "PREMIUM TEST"
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 16 16"
                              fill="none"
                              className="h-3 w-3"
                            >
                              <rect
                                x="3.25"
                                y="7"
                                width="9.5"
                                height="7"
                                rx="1.5"
                                stroke="currentColor"
                                strokeWidth="1.5"
                              />
                              <path
                                d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"
                                stroke="currentColor"
                                strokeWidth="1.5"
                              />
                            </svg>
                            PREMIUM · LOCKED
                          </span>
                        )
                      ) : (
                        "FREE"
                      )}
                    </span>
                  </div>
                  {metadata && (
                    <p className="mt-2 text-sm text-slate-400">{metadata}</p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
                    {test.total_questions !== null && (
                      <span>{test.total_questions} questions</span>
                    )}
                    {test.duration_minutes !== null && (
                      <span>{test.duration_minutes} minutes</span>
                    )}
                    {test.marks_per_question !== null && (
                      <span>{test.marks_per_question} marks/question</span>
                    )}
                    {test.total_marks !== null && (
                      <span>{test.total_marks} maximum marks</span>
                    )}
                    {test.negative_marks !== null && (
                      <span>
                        −{test.negative_marks} penalty per wrong answer
                      </span>
                    )}
                    {test.qualifying_only && (
                      <span>
                        Qualifying only
                        {test.qualification_threshold_percent === null
                          ? ""
                          : ` · ${test.qualification_threshold_percent}% threshold`}
                      </span>
                    )}
                    {test.sectional_cutoff_percent !== null && (
                      <span>
                        {test.sectional_cutoff_percent}% sectional cutoff
                      </span>
                    )}
                    {test.branch_selection?.required && (
                      <span>{test.branch_selection.label} required</span>
                    )}
                    <span>
                      {test.timing_mode === "overall"
                        ? test.section_count
                          ? "Overall timer · free section switching"
                          : "Overall timer"
                        : test.section_order_sequential &&
                            !test.allow_section_navigation
                          ? "Sequential sectional timers"
                          : "Sectional timers"}
                    </span>
                  </div>
                  <Link
                    href={testPath}
                    className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-cyan-500 to-violet-500 px-4 text-sm font-bold text-white transition hover:brightness-110"
                  >
                    {test.access_type === "premium"
                      ? test.premium_access_granted
                        ? "Start test"
                        : "View test details"
                      : "Start test"}
                  </Link>
                </motion.article>
              );
            })
          )}
          {!testsLoading && !testsError && sectionTests.length === 0 && (
            <CatalogEmptyState message="No tests available yet." />
          )}
        </div>
      )}
    </div>
  );
}

function CatalogEmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-3xl border border-dashed border-white/15 bg-white/[0.025] p-8 text-sm text-slate-400 sm:col-span-2 lg:col-span-3">
      {message}
    </div>
  );
}

function CatalogNotFound() {
  return (
    <div
      role="alert"
      className="rounded-3xl border border-white/10 bg-white/[0.035] p-8 text-slate-300"
    >
      This catalogue item is unavailable.
    </div>
  );
}
