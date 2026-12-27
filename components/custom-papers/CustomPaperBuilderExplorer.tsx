"use client";

import Link from "@/components/MotionLink";
import { useState } from "react";
import { useTheme } from "@/components/ThemeProvider";
import CustomPaperBuilderWorkspace from "@/components/topic-wise/CustomPaperBuilderWorkspace";

type BuilderSectionTab = "automatic" | "manual" | "saved" | "history";

const BUILDER_TABS: ReadonlyArray<{ id: BuilderSectionTab; label: string }> = [
  { id: "automatic", label: "Automatic Paper Builder" },
  { id: "manual", label: "Manual Paper Builder" },
  { id: "saved", label: "Saved Papers" },
  { id: "history", label: "Paper History" },
];

export default function CustomPaperBuilderExplorer({
  examSlug,
  examName,
  catalogHref,
  initialTab = "automatic",
}: {
  examSlug: string;
  examName: string;
  catalogHref: string;
  initialTab?: BuilderSectionTab;
}) {
  const { resolvedTheme, isDark } = useTheme();
  const pureBlack = resolvedTheme === "pure-black";
  const [activeTab, setActiveTab] = useState<BuilderSectionTab>(initialTab);

  const surfaceClass = pureBlack
    ? "border-white/15 bg-black"
    : isDark
      ? "border-white/[0.08] bg-[#0b1629]/90"
      : "border-slate-200 bg-white shadow-sm";
  const headingClass = isDark ? "text-white" : "text-slate-900";
  const mutedTextClass = isDark ? "text-slate-400" : "text-slate-600";

  return (
    <div className="mx-auto w-full max-w-7xl">
      <div className={`mb-6 rounded-3xl border p-5 sm:p-7 lg:p-8 ${surfaceClass}`}>
        <nav
          aria-label="Breadcrumb"
          className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-sm ${mutedTextClass}`}
        >
          <Link
            href="/exams"
            shared
            className={`font-semibold transition ${
              isDark ? "text-cyan-200 hover:text-cyan-100" : "text-blue-700 hover:text-blue-800"
            }`}
          >
            Exams
          </Link>
          <span aria-hidden="true">/</span>
          <Link
            href={catalogHref}
            shared
            className={`font-semibold transition ${
              isDark ? "text-cyan-200 hover:text-cyan-100" : "text-blue-700 hover:text-blue-800"
            }`}
          >
            {examName}
          </Link>
          <span aria-hidden="true">/</span>
          <span className={headingClass}>Custom Paper Builder</span>
        </nav>

        <p
          className={`mt-5 text-[10px] font-bold tracking-[0.24em] ${
            isDark ? "text-cyan-300" : "text-blue-600"
          }`}
        >
          CUSTOM PAPER BUILDER
        </p>
        <h1 className={`mt-2 text-3xl font-black tracking-tight sm:text-4xl ${headingClass}`}>
          Custom Paper Builder
        </h1>
        <p className={`mt-3 max-w-2xl text-sm leading-6 ${mutedTextClass}`}>
          Create personalized mock papers automatically or manually, access your saved
          papers, and review past paper history for {examName}.
        </p>

        <div
          role="tablist"
          aria-label="Custom Paper Builder Sections"
          className={`mt-5 inline-flex flex-wrap gap-1.5 rounded-2xl border p-1.5 ${
            pureBlack
              ? "border-white/15 bg-black"
              : isDark
                ? "border-white/10 bg-[#060d1b]"
                : "border-slate-200 bg-slate-100"
          }`}
        >
          {BUILDER_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold transition ${
                  active
                    ? "bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-sm"
                    : isDark
                      ? "text-slate-300 hover:bg-white/[0.06] hover:text-white"
                      : "text-slate-700 hover:bg-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <CustomPaperBuilderWorkspace
        examSlug={examSlug}
        examName={examName}
        activeTab={activeTab}
        customRouteBasePath={`/exams/custom-paper-builder/${encodeURIComponent(examSlug)}/custom`}
      />
    </div>
  );
}
