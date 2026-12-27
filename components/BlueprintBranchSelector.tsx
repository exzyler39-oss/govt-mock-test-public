"use client";

import type { BranchSelectionConfig } from "@/lib/exams";

export default function BlueprintBranchSelector({
  config,
  value,
  onChange,
}: {
  config: BranchSelectionConfig;
  value: string;
  onChange: (value: string) => void;
}) {
  const inputId = "blueprint-branch-selection";
  const helpId = `${inputId}-help`;

  return (
    <div className="rounded-2xl border border-sky-300/15 bg-sky-300/[0.04] p-5">
      <label
        htmlFor={inputId}
        className="block text-sm font-bold text-white"
      >
        {config.label}
        {config.required && <span className="ml-1 text-rose-300">Required</span>}
      </label>
      <select
        id={inputId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={helpId}
        aria-required={config.required}
        className="mt-3 min-h-12 w-full rounded-xl border border-white/10 bg-slate-950 px-4 text-sm text-white outline-none transition focus-visible:border-sky-300/60 focus-visible:ring-2 focus-visible:ring-sky-300/20"
      >
        <option value="">Choose an option</option>
        {config.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <p id={helpId} className="mt-2 text-xs leading-5 text-slate-400">
        Your selection is saved with the server-created test attempt.
      </p>
      {config.required && config.options.length === 0 && (
        <p role="alert" className="mt-2 text-sm text-rose-200">
          Branch options are missing from this test&apos;s blueprint.
        </p>
      )}
    </div>
  );
}
