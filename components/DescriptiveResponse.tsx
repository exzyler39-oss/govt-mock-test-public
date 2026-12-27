"use client";

import type { CSSProperties } from "react";

export default function DescriptiveResponse({
  label,
  prompt,
  value,
  onChange,
  disabled,
  rows = 10,
  textColor,
  borderColor,
}: {
  label: string;
  prompt: string | null;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  rows?: number;
  textColor: string;
  borderColor: string;
}) {
  const textareaStyle: CSSProperties = {
    color: textColor,
    borderColor,
  };

  return (
    <label className="block">
      <span className="mb-2 block text-sm font-bold">{label}</span>
      {prompt && (
        <span
          className="mb-3 block whitespace-pre-wrap text-sm leading-6"
          style={{ color: textColor }}
        >
          {prompt}
        </span>
      )}
      <textarea
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        rows={rows}
        className="w-full resize-y rounded-2xl border bg-slate-950/40 p-4 text-sm leading-6 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
        style={textareaStyle}
      />
    </label>
  );
}
