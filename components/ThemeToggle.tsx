"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  THEME_OPTIONS,
  useTheme,
  type ThemePreference,
} from "@/components/ThemeProvider";
import { popoverMotionProps } from "@/lib/spatial-motion";

type ThemeToggleProps = {
  align?: "center" | "right";
  variant?: "navbar" | "compact";
  className?: string;
};

function ThemeOptionIcon({
  themeId,
  className = "h-5 w-5",
}: {
  themeId: ThemePreference;
  className?: string;
}) {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");

  if (themeId === "light") {
    const auraId = `bright-aura-${uid}`;
    const coreId = `bright-core-${uid}`;
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 32 32"
        fill="none"
        className={className}
      >
        <defs>
          <radialGradient id={auraId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FDE047" stopOpacity="0.55" />
            <stop offset="65%" stopColor="#F59E0B" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={coreId} x1="6" y1="6" x2="26" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="55%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#EA580C" />
          </linearGradient>
        </defs>
        <circle cx="16" cy="16" r="14" fill={`url(#${auraId})`} />
        <path
          d="M16 3.5L17.45 7.7H14.55L16 3.5ZM16 28.5L14.55 24.3H17.45L16 28.5ZM3.5 16L7.7 14.55V17.45L3.5 16ZM28.5 16L24.3 17.45V14.55L28.5 16Z"
          fill={`url(#${coreId})`}
        />
        <path
          d="M7.15 7.15L10.35 9.15L9.15 10.35L7.15 7.15ZM24.85 24.85L21.65 22.85L22.85 21.65L24.85 24.85ZM24.85 7.15L22.85 10.35L21.65 9.15L24.85 7.15ZM7.15 24.85L9.15 21.65L10.35 22.85L7.15 24.85Z"
          fill="#F59E0B"
          fillOpacity="0.88"
        />
        <circle
          cx="16"
          cy="16"
          r="6.25"
          fill={`url(#${coreId})`}
          stroke="#FEF9C3"
          strokeWidth="0.9"
        />
        <circle cx="14.2" cy="14.2" r="2.1" fill="#FFFBEB" fillOpacity="0.72" />
      </svg>
    );
  }

  if (themeId === "pure-black") {
    const ringId = `obsidian-ring-${uid}`;
    const coronaId = `obsidian-corona-${uid}`;
    const glintId = `obsidian-glint-${uid}`;
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 32 32"
        fill="none"
        className={`${className} drop-shadow-[0_0_6px_rgba(244,244,245,0.28)]`}
      >
        <defs>
          <linearGradient id={ringId} x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="50%" stopColor="#D4D4D8" />
            <stop offset="100%" stopColor="#52525B" />
          </linearGradient>
          <linearGradient id={coronaId} x1="25" y1="6" x2="7" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="45%" stopColor="#E4E4E7" />
            <stop offset="100%" stopColor="#71717A" stopOpacity="0.45" />
          </linearGradient>
          <radialGradient id={glintId} cx="72%" cy="28%" r="48%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Subtle outer precision orbital hairline */}
        <circle
          cx="16"
          cy="16"
          r="12.2"
          stroke={`url(#${ringId})`}
          strokeWidth="0.9"
          strokeOpacity="0.45"
          strokeDasharray="18 5"
        />
        {/* Crisp eclipse shadow void + silver-white lunar crescent */}
        <circle cx="15" cy="16.8" r="8.8" fill="#050507" stroke="#3F3F46" strokeWidth="0.7" />
        <path
          d="M17.2 5.4A10.7 10.7 0 1 1 6.4 20.95A8.6 8.6 0 1 0 17.2 5.4Z"
          fill={`url(#${coronaId})`}
        />
        {/* Razor-thin diagonal eclipse ring sweep */}
        <ellipse
          cx="16"
          cy="16"
          rx="13.2"
          ry="4.2"
          transform="rotate(-32 16 16)"
          stroke={`url(#${ringId})`}
          strokeWidth="1.25"
          strokeOpacity="0.88"
        />
        {/* Four-point platinum star glint on upper-right rim */}
        <path
          d="M23.6 5.4L24.3 7.5L26.4 8.2L24.3 8.9L23.6 11L22.9 8.9L20.8 8.2L22.9 7.5L23.6 5.4Z"
          fill="#FFFFFF"
        />
        <circle cx="23.6" cy="8.2" r="3.4" fill={`url(#${glintId})`} />
      </svg>
    );
  }

  const auraId = `nexora-aura-${uid}`;
  const frameId = `nexora-frame-${uid}`;
  const coreId = `nexora-core-${uid}`;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      fill="none"
      className={`${className} drop-shadow-[0_0_8px_rgba(168,85,247,0.72)]`}
    >
      <defs>
        <radialGradient id={auraId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#C084FC" stopOpacity="0.45" />
          <stop offset="65%" stopColor="#8B5CF6" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#6366F1" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={frameId} x1="6" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F5D0FE" />
          <stop offset="50%" stopColor="#A855F7" />
          <stop offset="100%" stopColor="#6366F1" />
        </linearGradient>
        <linearGradient id={coreId} x1="16" y1="10" x2="16" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="55%" stopColor="#E879F9" />
          <stop offset="100%" stopColor="#A855F7" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="13.5" fill={`url(#${auraId})`} />
      <path
        d="M16 4.5L25.8 10.2V21.8L16 27.5L6.2 21.8V10.2L16 4.5Z"
        stroke={`url(#${frameId})`}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      <path
        d="M16 10.4L21.2 16L16 21.6L10.8 16L16 10.4Z"
        fill={`url(#${coreId})`}
      />
    </svg>
  );
}

function ThemePreviewSwatch({ themeId }: { themeId: ThemePreference }) {
  if (themeId === "light") {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-9 shrink-0 items-center justify-end rounded-md border border-amber-300/70 bg-[#f8fafc] p-1 shadow-inner"
      >
        <span className="h-full w-4 rounded-[3px] border border-slate-200 bg-white" />
        <span className="ml-0.5 h-2 w-2 rounded-full bg-amber-500" />
      </span>
    );
  }

  if (themeId === "pure-black") {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-9 shrink-0 items-center justify-end rounded-md border border-zinc-700/80 bg-[#000000] p-1"
      >
        <span className="h-full w-4 rounded-[3px] border border-zinc-800 bg-[#111113]" />
        <span className="ml-0.5 h-2 w-2 rounded-full bg-zinc-200" />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-9 shrink-0 items-center justify-end rounded-md border border-purple-400/40 bg-[#06081a] p-1 shadow-[0_0_10px_rgba(168,85,247,0.2)]"
    >
      <span className="h-full w-4 rounded-[3px] border border-purple-400/30 bg-[#111834]" />
      <span className="ml-0.5 h-2 w-2 rounded-full bg-purple-400" />
    </span>
  );
}

export default function ThemeToggle({
  align = "center",
  variant = "navbar",
  className = "",
}: ThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  const currentOption =
    THEME_OPTIONS.find((item) => item.id === resolvedTheme) ?? THEME_OPTIONS[0];
  const isLight = resolvedTheme === "light";
  const isPureBlack = resolvedTheme === "pure-black";

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function openAndFocus(focusIndex?: number) {
    setOpen(true);
    const activeIndex = THEME_OPTIONS.findIndex(
      (item) => item.id === resolvedTheme,
    );
    const targetIndex =
      typeof focusIndex === "number"
        ? focusIndex
        : activeIndex >= 0
          ? activeIndex
          : 0;
    requestAnimationFrame(() => {
      itemRefs.current[targetIndex]?.focus();
    });
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openAndFocus(0);
      } else {
        itemRefs.current[0]?.focus();
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openAndFocus(THEME_OPTIONS.length - 1);
      } else {
        itemRefs.current[THEME_OPTIONS.length - 1]?.focus();
      }
    }
  }

  function handleMenuKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      itemRefs.current[(index + 1) % THEME_OPTIONS.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      itemRefs.current[
        (index - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length
      ]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      itemRefs.current[THEME_OPTIONS.length - 1]?.focus();
    }
  }

  const triggerAppearance = isLight
    ? "border-slate-300/90 bg-white text-amber-600 hover:border-amber-400/80 hover:bg-amber-50/40"
    : isPureBlack
      ? "border-zinc-700/80 bg-[#090909] text-zinc-100 hover:border-zinc-400/70 hover:bg-[#121214]"
      : "border-purple-500/40 bg-[#0b1328] text-purple-200 shadow-[0_0_16px_rgba(168,85,247,0.22)] hover:border-purple-400/75 hover:bg-[#131d3b]";

  const menuSurface = isLight
    ? "border-slate-200/95 bg-white/98 text-slate-900 shadow-[0_24px_60px_rgba(15,23,42,0.16)]"
    : isPureBlack
      ? "border-zinc-800 bg-[#070708]/98 text-white shadow-[0_26px_70px_rgba(0,0,0,0.95)]"
      : "border-purple-500/25 bg-[#091225]/98 text-slate-50 shadow-[0_26px_70px_rgba(2,6,23,0.85),0_0_32px_rgba(139,92,246,0.12)]";

  const positionClass =
    align === "right"
      ? "fixed inset-x-3 top-[74px] mx-auto sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+10px)] sm:mx-0"
      : "fixed inset-x-3 top-[74px] mx-auto sm:absolute sm:inset-x-auto sm:left-1/2 sm:top-[calc(100%+10px)] sm:mx-0 sm:-translate-x-1/2";

  return (
    <div ref={containerRef} className={`relative inline-flex ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Theme: ${currentOption.label}. Open theme selector`}
        title={`Theme: ${currentOption.label}`}
        data-theme-trigger
        onClick={() => (open ? setOpen(false) : openAndFocus())}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex ${
          variant === "compact"
            ? "h-10 gap-2 rounded-xl px-3"
            : "h-10 w-10 rounded-full"
        } shrink-0 items-center justify-center border shadow-sm transition-all duration-200 hover:scale-[1.04] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-400 motion-reduce:transition-none ${triggerAppearance}`}
      >
        <ThemeOptionIcon themeId={resolvedTheme} className="h-6 w-6" />
        {variant === "compact" && (
          <span className="hidden text-[11px] font-bold tracking-[0.06em] sm:inline">
            {currentOption.shortLabel}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={menuId}
            role="menu"
            aria-label="Theme mode selector"
            data-theme-selector-menu
            {...popoverMotionProps}
            className={`${positionClass} z-[120] w-[min(332px,calc(100vw-24px))] origin-top rounded-2xl border p-2.5 backdrop-blur-xl ${menuSurface}`}
          >
          <div
            className={`mb-2 flex items-center justify-between border-b px-2.5 pb-2 pt-0.5 ${
              isLight
                ? "border-slate-200/85"
                : isPureBlack
                  ? "border-zinc-800/90"
                  : "border-purple-400/15"
            }`}
          >
            <span
              className={`text-[10px] font-bold uppercase tracking-[0.18em] ${
                isLight
                  ? "text-slate-500"
                  : isPureBlack
                    ? "text-zinc-400"
                    : "text-slate-400"
              }`}
            >
              Theme Experience
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-[0.08em] ${
                isLight
                  ? "bg-amber-50 text-amber-700 border border-amber-200/80"
                  : isPureBlack
                    ? "bg-zinc-900 text-zinc-100 border border-zinc-700/80"
                    : "bg-purple-500/15 text-purple-200 border border-purple-400/35"
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  isLight
                    ? "bg-amber-500"
                    : isPureBlack
                      ? "bg-white"
                      : "bg-purple-400 shadow-[0_0_6px_rgba(192,132,252,0.9)]"
                }`}
              />
              {currentOption.shortLabel}
            </span>
          </div>

          <div className="grid gap-1.5">
            {THEME_OPTIONS.map((option, index) => {
              const selected = resolvedTheme === option.id;

              const optionCardStyle = (() => {
                if (selected) {
                  if (option.id === "light") {
                    return isLight
                      ? "border-amber-400/60 bg-amber-50/80 text-slate-950 shadow-sm"
                      : "border-amber-400/50 bg-amber-500/12 text-white shadow-sm";
                  }
                  if (option.id === "dark-purple") {
                    return isLight
                      ? "border-purple-500/55 bg-purple-50/85 text-slate-950 shadow-[0_4px_16px_rgba(147,51,234,0.12)]"
                      : "border-purple-400/60 bg-purple-500/14 text-white shadow-[0_0_20px_rgba(168,85,247,0.18)]";
                  }
                  return isLight
                    ? "border-zinc-500/50 bg-zinc-100 text-slate-950 shadow-sm"
                    : "border-zinc-300/60 bg-zinc-900/95 text-white shadow-[0_0_16px_rgba(255,255,255,0.08)]";
                }

                return isLight
                  ? "border-transparent text-slate-700 hover:border-slate-200/90 hover:bg-slate-100/80"
                  : isPureBlack
                    ? "border-transparent text-zinc-300 hover:border-zinc-800 hover:bg-[#111113] hover:text-white"
                    : "border-transparent text-slate-300 hover:border-purple-400/20 hover:bg-white/[0.05] hover:text-white";
              })();

              const badgeStyle = (() => {
                if (option.id === "light") {
                  return isLight
                    ? "border-amber-200/90 bg-amber-50/90"
                    : "border-amber-400/25 bg-[#19150b]";
                }
                if (option.id === "dark-purple") {
                  return isLight
                    ? "border-purple-200/90 bg-[#140e2e]"
                    : "border-purple-400/35 bg-[#110c2a]";
                }
                return isLight
                  ? "border-zinc-300/80 bg-zinc-950"
                  : "border-zinc-700/80 bg-[#040405]";
              })();

              const checkBadgeColor =
                option.id === "light"
                  ? isLight
                    ? "bg-amber-500 text-white"
                    : "bg-amber-400 text-slate-950"
                  : option.id === "dark-purple"
                    ? "bg-purple-500 text-white shadow-[0_0_8px_rgba(168,85,247,0.75)]"
                    : isLight
                      ? "bg-zinc-900 text-white"
                      : "bg-zinc-100 text-zinc-950";

              return (
                <button
                  key={option.id}
                  ref={(node) => {
                    itemRefs.current[index] = node;
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-theme-option={option.id}
                  onClick={() => {
                    setTheme(option.id);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  onKeyDown={(event) => handleMenuKeyDown(event, index)}
                  className={`group flex w-full items-center gap-3 rounded-xl border px-2.5 py-2.5 text-left transition-all duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-400 motion-reduce:transition-none ${optionCardStyle}`}
                >
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none ${badgeStyle}`}
                  >
                    <ThemeOptionIcon themeId={option.id} className="h-7 w-7" />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-extrabold tracking-[0.06em]">
                        {option.label}
                      </span>
                      {selected && (
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] ${
                            option.id === "light"
                              ? isLight
                                ? "bg-amber-100 text-amber-800"
                                : "bg-amber-400/20 text-amber-200"
                              : option.id === "dark-purple"
                                ? isLight
                                  ? "bg-purple-100 text-purple-800"
                                  : "bg-purple-400/20 text-purple-200"
                                : isLight
                                  ? "bg-zinc-200 text-zinc-900"
                                  : "bg-zinc-800 text-zinc-100"
                          }`}
                        >
                          Active
                        </span>
                      )}
                    </span>
                    <span
                      className={`mt-0.5 block truncate text-[11px] leading-tight ${
                        isLight
                          ? selected
                            ? "text-slate-600"
                            : "text-slate-500"
                          : selected
                            ? "text-zinc-300"
                            : "text-zinc-400"
                      }`}
                    >
                      {option.description}
                    </span>
                  </span>

                  <ThemePreviewSwatch themeId={option.id} />

                  <span
                    aria-hidden="true"
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-all duration-150 ${
                      selected
                        ? `scale-100 opacity-100 ${checkBadgeColor}`
                        : "scale-75 opacity-0"
                    }`}
                  >
                    <svg viewBox="0 0 16 16" fill="none" className="h-3 w-3">
                      <path
                        d="M3.5 8.2L6.6 11.2L12.5 5.2"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                </button>
              );
            })}
          </div>
        </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
