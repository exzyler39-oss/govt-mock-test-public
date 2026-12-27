"use client";

import Link from "@/components/MotionLink";
import { UiIcon } from "@/components/icons/UiIcons";
import { useEffect, useState } from "react";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import { useOptionalPremiumStatus } from "@/components/PremiumStatusProvider";
import type {
  PlayTogetherEligibility,
  PlayTogetherRoomSummary,
} from "@/lib/play-together/types";

type PlayTogetherQuickPayload = {
  authenticated?: boolean;
  eligibility?: PlayTogetherEligibility;
  activeRoom?: PlayTogetherRoomSummary | null;
};

type Props = {
  variant: "home" | "dashboard";
};

export default function PlayTogetherPromoCard({ variant }: Props) {
  const { user, authLoading } = useNavigationProfile();
  const premium = useOptionalPremiumStatus();
  const [quickData, setQuickData] = useState<PlayTogetherQuickPayload | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    if (authLoading || !user) {
      return () => {
        active = false;
      };
    }

    fetch("/api/play-together", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as PlayTogetherQuickPayload;
      })
      .then((payload) => {
        if (!active || !payload) return;
        setQuickData(payload);
      })
      .catch(() => {
        // Non-blocking overview card fallback
      });

    return () => {
      active = false;
    };
  }, [authLoading, user, premium?.status]);

  const planCode = quickData?.eligibility?.planCode?.toLowerCase() ?? null;
  const isStarterPlan =
    Boolean(user) && quickData?.eligibility?.reason === "starter_plan";
  const isEligible =
    Boolean(user) && quickData?.eligibility?.eligible === true;
  const activeRoom = user ? quickData?.activeRoom ?? null : null;

  if (variant === "home") {
    return (
      <div className="mb-5 rounded-2xl border border-cyan-300/20 bg-gradient-to-r from-cyan-400/[0.08] via-slate-900/75 to-emerald-400/[0.08] px-4 py-3.5 shadow-[0_12px_32px_rgba(2,6,23,0.35)] sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/35 bg-cyan-400/15 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-cyan-100">
                <UiIcon name="zap" className="h-3 w-3" />
                PLAY TOGETHER
              </span>
              {isEligible ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/35 bg-emerald-400/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-100">
                  ✓ Unlocked on {planCode === "pro" ? "Pro" : "Plus"}
                </span>
              ) : isStarterPlan ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/30 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-100">
                  <UiIcon name="lock" className="h-3 w-3" /> Plus &amp; Pro Only (Starter Locked)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-bold text-slate-200">
                  Plus &amp; Pro Feature
                </span>
              )}
            </div>
            <p className="mt-1.5 text-sm font-bold text-white">
              Take the same mock test together with 2–3 students in a private room.
            </p>
            <p className="mt-0.5 text-xs text-slate-300">
              Synchronized timer, live lobby, private answers, and instant room ranking after completion.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {activeRoom ? (
              <Link
                href={`/play-together/room/${encodeURIComponent(activeRoom.roomCode)}`}
                className="inline-flex min-h-10 items-center justify-center rounded-xl bg-gradient-to-r from-emerald-300 to-cyan-300 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:brightness-105"
              >
                Rejoin Room {activeRoom.roomCode}
              </Link>
            ) : isEligible ? (
              <>
                <Link
                  href="/play-together?mode=create"
                  className="inline-flex min-h-10 items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 to-sky-400 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:brightness-105"
                >
                  Create Room
                </Link>
                <Link
                  href="/play-together?mode=join"
                  className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-bold text-white transition hover:bg-white/[0.12]"
                >
                  Join Room
                </Link>
              </>
            ) : user && quickData === null ? (
              <Link
                href="/play-together"
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-bold text-white transition hover:bg-white/[0.12]"
              >
                Open Play Together
              </Link>
            ) : (
              <Link
                href="/subscription#play-together-comparison"
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-400/15 px-4 py-2 text-xs font-extrabold text-amber-100 transition hover:bg-amber-400/25"
              >
                {isStarterPlan ? "Upgrade to Plus / Pro" : "Unlock with Plus / Pro"}
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Play Together Mock Tests"
      className="mt-8 overflow-hidden rounded-[26px] border border-cyan-200/60 bg-gradient-to-br from-white via-cyan-50/40 to-emerald-50/40 p-5 shadow-sm dark:border-cyan-400/20 dark:from-[#0c1425] dark:via-[#0b1829] dark:to-[#091a1d] sm:p-6"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/25 bg-cyan-500/10 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] text-cyan-700 dark:border-cyan-300/30 dark:bg-cyan-400/15 dark:text-cyan-200">
              <UiIcon name="zap" className="h-3.5 w-3.5" /> PLAY TOGETHER
            </span>
            {isEligible ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:border-emerald-300/30 dark:bg-emerald-400/15 dark:text-emerald-200">
                ✓ {planCode === "pro" ? "Pro" : "Plus"} Access Active
              </span>
            ) : isStarterPlan ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/10 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-200">
                <UiIcon name="lock" className="h-3.5 w-3.5" /> Locked on Starter (Plus &amp; Pro Only)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white/80 px-2.5 py-0.5 text-xs font-bold text-slate-600 dark:border-white/15 dark:bg-white/[0.06] dark:text-slate-300">
                Plus (₹249) &amp; Pro (₹379)
              </span>
            )}
          </div>

          <h2 className="mt-2.5 text-xl font-black tracking-tight text-slate-950 dark:text-white">
            Live Group Mock Tests (2–3 Students)
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
            Create a private room or join with a friend&apos;s room code. Everyone starts the exact same mock test at the same server time and compares scores, accuracy, and rank afterward.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {activeRoom ? (
            <Link
              href={`/play-together/room/${encodeURIComponent(activeRoom.roomCode)}`}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-emerald-700 dark:bg-emerald-400 dark:text-slate-950 dark:hover:bg-emerald-300"
            >
              Rejoin Active Room ({activeRoom.roomCode}) →
            </Link>
          ) : isEligible ? (
            <>
              <Link
                href="/play-together?mode=create"
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-blue-700 dark:bg-cyan-300 dark:text-slate-950 dark:hover:bg-cyan-200"
              >
                Create Room
              </Link>
              <Link
                href="/play-together?mode=join"
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-800 transition hover:bg-slate-100 dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12]"
              >
                Join Room
              </Link>
            </>
          ) : user && quickData === null ? (
            <Link
              href="/play-together"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-800 transition hover:bg-slate-100 dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12]"
            >
              Open Play Together
            </Link>
          ) : (
            <Link
              href="/subscription#play-together-comparison"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-amber-400/50 bg-amber-100 px-5 py-2.5 text-sm font-extrabold text-amber-900 transition hover:bg-amber-200 dark:border-amber-300/35 dark:bg-amber-400/15 dark:text-amber-100 dark:hover:bg-amber-400/25"
            >
              {isStarterPlan
                ? "Upgrade to Plus or Pro"
                : "View Plus & Pro Plans"}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
