"use client";

import Link from "@/components/MotionLink";
import Image from "next/image";
import { getExamConfiguration, getExamFromTestSlug } from "@/lib/exams";
import type { ChangeEvent, FormEvent, RefObject } from "react";
import { useRef, useState } from "react";
import ProfileAvatarCropDialog from "@/components/profile/ProfileAvatarCropDialog";
import MotionPresence from "@/components/MotionPresence";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import type { PremiumMembershipStatusResponse } from "@/lib/premium-status";
import {
  FEEDBACK_CATEGORIES,
  type FeedbackCategory,
} from "@/lib/support";

export type ProfileData = {
  fullName: string | null;
  avatarUrl: string | null;
  avatarError: string | null;
  email: string | null;
  memberSince: string;
};

export type TrendPoint = {
  testTitle: string;
  value: number;
  completedAt: string | null;
};

export type RecentAttempt = {
  testTitle: string;
  testSlug: string | null;
  score: number | null;
  accuracy: number | null;
  correct: number;
  wrong: number;
  unanswered: number;
  completedAt: string | null;
  submissionKey: string | null;
};

export type RecentActivityAttempt = {
  id: string;
  testId: number;
  testTitle: string;
  testSlug: string | null;
  score: number | null;
  accuracy: number | null;
  activityAt: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  status: string;
  submissionKey: string | null;
  canViewResult: boolean;
};

export type TestHistory = {
  attemptedTests: number;
  completedTests: number;
  scoreCount: number;
  accuracyCount: number;
  bestScore: number | null;
  bestAccuracy: number | null;
  setNewPersonalBest: boolean;
  averageScore: number | null;
  averageAccuracy: number | null;
  totalCorrect: number;
  totalWrong: number;
  studyStreak: {
    current: number;
    longest: number;
    recentActivity: Array<{ date: string; attempts: number }>;
  };
  recent: RecentAttempt[];
  scoreTrend: TrendPoint[];
  accuracyTrend: TrendPoint[];
  recentActivity: RecentActivityAttempt[];
};

export type CatalogExam = {
  id: number;
  name: string;
  slug: string;
  groupName: string;
};

export type SavedQuestion = {
  savedId: string;
  questionNumber: number | null;
  section: string | null;
  testTitle: string;
  testSlug: string;
  questionText: string;
  options: Array<string | null>;
  correctOption: string | null;
  explanation: string | null;
  savedAt: string | null;
};

type Props = {
  displayName: string;
  profile: ProfileData | null;
  history: TestHistory | null;
  exams: CatalogExam[];
  selectedExams: CatalogExam[];
  selectedExamCount: number;
  savedQuestions: SavedQuestion[];
  savedQuestionCount: number | null;
  membership: PremiumMembershipStatusResponse | null;
  membershipLoading: boolean;
  membershipError: string;
  profileDataLoading: boolean;
  examDataLoading: boolean;
  savedQuestionsLoading: boolean;
  selectedExamId: string;
  fullName: string;
  editingName: boolean;
  pageError: string;
  success: string;
  profileError: string;
  examsError: string;
  savedQuestionsError: string;
  busyAction: string;
  avatarInputRef: RefObject<HTMLInputElement | null>;
  onRetry: () => void;
  onFullNameChange: (value: string) => void;
  onSelectedExamChange: (value: string) => void;
  onToggleNameEdit: () => void;
  onSaveName: (event: FormEvent<HTMLFormElement>) => void;
  onAvatarUpload: (event: ChangeEvent<HTMLInputElement>) => File | null;
  onCropAvatarSave: (file: File) => Promise<boolean>;
  onAddExam: (event: FormEvent<HTMLFormElement>) => void;
  onRemoveExam: (examId: number) => void;
  onRemoveSavedQuestion: (savedId: string) => void;
  onCreateTipOrder: (amount: number) => Promise<{
    orderId: string;
    amount: number;
    currency: string;
    keyId: string;
  }>;
  onVerifyTipPayment: (payment: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) => Promise<void>;
  onSubmitFeedback: (feedback: {
    category: FeedbackCategory;
    message: string;
    rating: number | null;
  }) => Promise<string>;
  onSignOut: () => void;
};

const cardClass =
  "rounded-[1.75rem] border border-white/[0.08] bg-[#0b1220]/90 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.16)] transition duration-200 hover:border-white/[0.13] sm:p-6";
const fieldClass =
  "min-h-11 w-full rounded-xl border border-white/10 bg-[#070d18] px-3.5 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-300/50 focus:ring-2 focus:ring-cyan-300/10 disabled:opacity-60";
const buttonClass =
  "inline-flex min-h-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-slate-200 transition hover:border-cyan-300/30 hover:bg-cyan-300/[0.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-50";

let razorpayScriptRequest: Promise<void> | null = null;

function ensureRazorpayCheckout() {
  if (typeof window.Razorpay === "function") return Promise.resolve();
  if (razorpayScriptRequest) return razorpayScriptRequest;

  razorpayScriptRequest = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => {
      if (typeof window.Razorpay === "function") {
        resolve();
      } else {
        reject(new Error("Secure checkout could not be initialized."));
      }
    };
    script.onerror = () => reject(new Error("Unable to load secure checkout."));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    razorpayScriptRequest = null;
    throw error;
  });
  return razorpayScriptRequest;
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      });
}

function getCorrectAnswer(
  correctOption: string | null,
  options: Array<string | null>,
) {
  if (!correctOption) return null;
  const normalized = correctOption
    .trim()
    .toUpperCase()
    .replace(/^OPTION[_ ]?/, "");
  const letter = normalized.match(/^([A-D])$/);
  const number = normalized.match(/^([1-4])$/);
  const index = letter
    ? letter[1].charCodeAt(0) - 65
    : number
      ? Number(number[1]) - 1
      : -1;
  const option = options[index];
  return index >= 0 && option
    ? `${String.fromCharCode(65 + index)}. ${option}`
    : correctOption;
}

function formatMetric(value: number | null | undefined, suffix = "") {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value.toFixed(1)}${suffix}`
    : "—";
}

function SectionHeading({
  eyebrow,
  title,
  detail,
}: {
  eyebrow: string;
  title: string;
  detail?: string;
}) {
  return (
    <div className="mb-5">
      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-300/75">
        {eyebrow}
      </p>
      <h2 className="mt-1.5 text-xl font-bold tracking-tight text-white sm:text-2xl">
        {title}
      </h2>
      {detail && (
        <p className="mt-1.5 text-sm leading-6 text-slate-400">{detail}</p>
      )}
    </div>
  );
}

function MetricCard({
  label,
  value,
  note,
  accent = "cyan",
}: {
  label: string;
  value: string | number;
  note: string;
  accent?: "cyan" | "violet" | "amber" | "emerald" | "blue";
}) {
  const accentClasses = {
    cyan: "bg-cyan-300",
    violet: "bg-violet-300",
    amber: "bg-amber-300",
    emerald: "bg-emerald-300",
    blue: "bg-blue-300",
  };
  return (
    <article className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4 transition duration-200 hover:-translate-y-0.5 hover:bg-white/[0.04]">
      <div className={`mb-3 h-1 w-8 rounded-full ${accentClasses[accent]}`} />
      <p className="text-xs font-medium text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-white sm:text-[1.75rem]">
        {value}
      </p>
      <p className="mt-1 text-[11px] text-slate-500">{note}</p>
    </article>
  );
}

function TrendChart({
  title,
  data,
  suffix,
  color,
  unavailable,
}: {
  title: string;
  data: TrendPoint[];
  suffix: string;
  color: string;
  unavailable: boolean;
}) {
  const points = data.slice().reverse();
  const values = points.map((point) => point.value);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const scale = Math.max(Math.abs(min), Math.abs(max), 1);
  const scaledMin = min / scale;
  const range = max / scale - scaledMin || 1;
  const coordinates = values.map((value, index) => ({
    x: points.length > 1 ? 12 + (index / (points.length - 1)) * 276 : 150,
    y: 68 - ((value / scale - scaledMin) / range) * 52,
  }));
  const path = coordinates
    .map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${x},${y}`)
    .join(" ");

  return (
    <div className="rounded-2xl border border-white/[0.06] bg-[#080e19]/70 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
        {points.length > 0 && (
          <span className="text-xs font-semibold tabular-nums text-slate-400">
            {formatMetric(points[points.length - 1].value)}
            {suffix}
          </span>
        )}
      </div>
      {unavailable ? (
        <div className="mt-4 grid h-28 place-items-center rounded-xl border border-dashed border-white/[0.08] px-4 text-center text-xs leading-5 text-slate-400">
          Analytics are unavailable until your test history loads.
        </div>
      ) : points.length < 2 ? (
        <div className="mt-4 grid h-28 place-items-center rounded-xl border border-dashed border-white/[0.08] px-4 text-center text-xs leading-5 text-slate-500">
          Complete more tests to unlock your performance trend.
        </div>
      ) : (
        <>
          <p className="mt-3 text-right text-[10px] tabular-nums text-slate-500">
            High {formatMetric(max)}
            {suffix}
          </p>
          <svg
            className="mt-3 h-28 w-full overflow-visible"
            viewBox="0 0 300 82"
            role="img"
            aria-label={`${title} over recent completed tests`}
            preserveAspectRatio="none"
          >
            <path
              d="M12 70H288"
              stroke="rgb(148 163 184 / 14%)"
              strokeWidth="1"
            />
            <path
              d={path}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {coordinates.map((point, index) => (
              <circle
                key={`${points[index].completedAt ?? index}-${index}`}
                cx={point.x}
                cy={point.y}
                r="3"
                fill={color}
              >
                <title>
                  {points[index].testTitle} ·{" "}
                  {formatDate(points[index].completedAt)} ·{" "}
                  {formatMetric(values[index])}
                  {suffix}
                </title>
              </circle>
            ))}
          </svg>
          <div className="mt-1 flex justify-between text-[10px] text-slate-500">
            <span>
              Low {formatMetric(min)}
              {suffix}
            </span>
            <span>{formatDate(points[0]?.completedAt)}</span>
            <span>{formatDate(points[points.length - 1]?.completedAt)}</span>
          </div>
        </>
      )}
    </div>
  );
}

function performanceDirection(accuracyTrend: TrendPoint[]) {
  if (accuracyTrend.length < 6) return null;
  // Compare the latest three valid accuracy results with the three before them.
  const latest = accuracyTrend.slice(0, 3);
  const previous = accuracyTrend.slice(3, 6);
  const average = (group: TrendPoint[]) =>
    group.reduce((sum, attempt) => sum + attempt.value, 0) / group.length;
  const change = average(latest) - average(previous);
  return {
    change: Math.abs(change),
    direction: change > 0.05 ? "up" : change < -0.05 ? "down" : "steady",
  } as const;
}

function Achievement({
  title,
  detail,
  unlocked,
  marker,
}: {
  title: string;
  detail: string;
  unlocked: boolean;
  marker: string;
}) {
  return (
    <li
      className={`flex min-w-0 items-center gap-3 rounded-xl border p-3 ${
        unlocked
          ? "border-cyan-300/15 bg-cyan-300/[0.045]"
          : "border-white/[0.06] bg-white/[0.015]"
      }`}
    >
      <span
        aria-hidden="true"
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-xs font-bold ${
          unlocked
            ? "bg-cyan-300/10 text-cyan-200"
            : "bg-white/[0.04] text-slate-400"
        }`}
      >
        {marker}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-xs font-semibold ${unlocked ? "text-slate-100" : "text-slate-300"}`}
        >
          {title}
        </span>
        <span className="mt-0.5 block truncate text-[10px] text-slate-500">
          {detail}
        </span>
      </span>
      <span
        className={`text-[9px] font-bold uppercase tracking-wider ${unlocked ? "text-emerald-300" : "text-slate-400"}`}
      >
        {unlocked ? "Earned" : "Locked"}
      </span>
    </li>
  );
}

export default function ProfileDashboardView({
  displayName,
  profile,
  history,
  exams,
  selectedExams,
  selectedExamCount,
  savedQuestions,
  savedQuestionCount,
  membership,
  membershipLoading,
  membershipError,
  profileDataLoading,
  examDataLoading,
  savedQuestionsLoading,
  selectedExamId,
  fullName,
  editingName,
  pageError,
  success,
  profileError,
  examsError,
  savedQuestionsError,
  busyAction,
  avatarInputRef,
  onRetry,
  onFullNameChange,
  onSelectedExamChange,
  onToggleNameEdit,
  onSaveName,
  onAvatarUpload,
  onCropAvatarSave,
  onAddExam,
  onRemoveExam,
  onRemoveSavedQuestion,
  onCreateTipOrder,
  onVerifyTipPayment,
  onSubmitFeedback,
  onSignOut,
}: Props) {
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropPreviewUrl, setCropPreviewUrl] = useState<string | null>(null);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [loadedAvatarUrl, setLoadedAvatarUrl] = useState<string | null>(null);
  const {
    user: navigationUser,
    avatarUrl: navigationAvatarUrl,
    avatarUserId,
  } = useNavigationProfile();
  const profileAvatarUrl =
    navigationUser && avatarUserId === navigationUser.id
      ? navigationAvatarUrl ?? profile?.avatarUrl
      : profile?.avatarUrl;
  const [shareStatus, setShareStatus] = useState("");
  const [activeProfileOption, setActiveProfileOption] = useState<
    "feedback" | "tip" | null
  >(null);
  const [feedbackCategory, setFeedbackCategory] =
    useState<FeedbackCategory>("General Feedback");
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [feedbackRating, setFeedbackRating] = useState<number | null>(null);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackSuccess, setFeedbackSuccess] = useState("");
  const [tipAmount, setTipAmount] = useState("20");
  const [customTipAmount, setCustomTipAmount] = useState("");
  const [tipState, setTipState] = useState<
    "idle" | "creating" | "checkout" | "verifying" | "success" | "failure" | "cancelled"
  >("idle");
  const [tipMessage, setTipMessage] = useState("");
  const tipVerificationStarted = useRef(false);
  const tipOrderCreationStarted = useRef(false);
  const hasCompletedTests = (history?.completedTests ?? 0) > 0;
  const hasAttemptData = history !== null;
  const scoreMetric =
    history && hasCompletedTests && history.scoreCount > 0
      ? formatMetric(history.averageScore)
      : "—";
  const bestScoreMetric =
    history && hasCompletedTests && history.scoreCount > 0
      ? formatMetric(history.bestScore)
      : "—";
  const accuracyMetric =
    history && hasCompletedTests && history.accuracyCount > 0
      ? formatMetric(history.averageAccuracy, "%")
      : "—";
  const recentActivity = history?.recentActivity ?? [];
  const scoreTrend = history?.scoreTrend ?? [];
  const accuracyTrend = history?.accuracyTrend ?? [];
  const direction = hasAttemptData ? performanceDirection(accuracyTrend) : null;
  const activities = history?.studyStreak.recentActivity ?? [];
  const achievements = [
    {
      title: "First test",
      detail: "Complete your first mock test",
      unlocked: hasCompletedTests,
      marker: "01",
    },
    {
      title: "Five completed",
      detail: "Finish five mock tests",
      unlocked: (history?.completedTests ?? 0) >= 5,
      marker: "05",
    },
    {
      title: "Ten completed",
      detail: "Finish ten mock tests",
      unlocked: (history?.completedTests ?? 0) >= 10,
      marker: "10",
    },
    {
      title: "90% accuracy",
      detail: "Reach 90% accuracy on a test",
      unlocked: (history?.bestAccuracy ?? 0) >= 90,
      marker: "90",
    },
    {
      title: "Personal best",
      detail: "Beat your earlier completed score",
      unlocked: history?.setNewPersonalBest ?? false,
      marker: "PB",
    },
    {
      title: "One-week streak",
      detail: "Study on seven consecutive days",
      unlocked: (history?.studyStreak.longest ?? 0) >= 7,
      marker: "7D",
    },
  ];

  async function copyShareUrl(url: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setShareStatus("Link copied");
        return;
      }
    } catch {
      // Fall through to the compatibility copy method.
    }

    const textArea = document.createElement("textarea");
    textArea.value = url;
    textArea.setAttribute("readonly", "");
    textArea.style.position = "fixed";
    textArea.style.opacity = "0";
    document.body.appendChild(textArea);

    let copied = false;
    try {
      textArea.select();
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      document.body.removeChild(textArea);
    }

    setShareStatus(
      copied
        ? "Link copied"
        : "Unable to copy the link. Copy the site address from your browser.",
    );
  }

  async function shareSite() {
    const shareUrl = window.location.origin;
    setShareStatus("");

    if (navigator.share) {
      try {
        await navigator.share({
          title: "Govt Mock Test",
          text: "Prepare smarter with Govt Mock Test.",
          url: shareUrl,
        });
        setShareStatus("Thanks for sharing");
        return;
      } catch (shareError) {
        if (
          shareError instanceof DOMException &&
          shareError.name === "AbortError"
        ) {
          return;
        }
        await copyShareUrl(shareUrl);
        return;
      }
    }

    await copyShareUrl(shareUrl);
  }

  async function handleFeedbackSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedbackError("");
    setFeedbackSuccess("");

    const message = feedbackMessage.trim();
    if (!message) {
      setFeedbackError("Please enter your feedback before submitting.");
      return;
    }
    if (message.length > 5000) {
      setFeedbackError("Feedback must be 5000 characters or fewer.");
      return;
    }

    try {
      const reference = await onSubmitFeedback({
        category: feedbackCategory,
        message,
        rating: feedbackRating,
      });
      setFeedbackMessage("");
      setFeedbackRating(null);
      setFeedbackSuccess(
        `Your feedback was submitted successfully. Reference ${reference}.`,
      );
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : "Unable to submit feedback. Please try again.",
      );
    }
  }

  async function startTipCheckout() {
    if (tipOrderCreationStarted.current) return;
    const rawAmount = tipAmount === "custom" ? customTipAmount.trim() : tipAmount;
    const amount = Number(rawAmount);
    if (
      !rawAmount ||
      !Number.isSafeInteger(amount) ||
      amount < 20 ||
      amount > 100_000
    ) {
      setTipState("failure");
      setTipMessage("Enter a whole-number tip between ₹20 and ₹100,000.");
      return;
    }

    tipOrderCreationStarted.current = true;
    setTipState("creating");
    setTipMessage("Preparing a secure checkout…");
    tipVerificationStarted.current = false;
    try {
      await ensureRazorpayCheckout();
      const order = await onCreateTipOrder(amount);
      if (!window.Razorpay) {
        throw new Error("Secure checkout could not be loaded. Please try again.");
      }

      setTipState("checkout");
      setTipMessage("Razorpay checkout is ready. Complete or cancel payment there.");
      let paymentSubmitted = false;
      let paymentFailed = false;
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: "Govt Mock Test",
        description: "Voluntary project tip",
        order_id: order.orderId,
        handler: (payment) => {
          if (tipVerificationStarted.current) return;
          paymentSubmitted = true;
          tipVerificationStarted.current = true;
          setTipState("verifying");
          setTipMessage("Payment details received. Verifying securely…");
          void onVerifyTipPayment(payment)
            .then(() => {
              setTipState("success");
              setTipMessage("Your tip was verified. Thank you for supporting the project.");
            })
            .catch((error: unknown) => {
              setTipState("failure");
              setTipMessage(
                error instanceof Error
                  ? `${error.message} This payment has not been confirmed. You can retry safely.`
                  : "This payment could not be verified. It has not been confirmed; you can retry safely.",
              );
            });
        },
        modal: {
          ondismiss: () => {
            if (paymentSubmitted || paymentFailed) return;
            setTipState("cancelled");
            setTipMessage(
              "Checkout was closed. No tip was confirmed; you can try again whenever you like.",
            );
          },
        },
        theme: { color: "#06b6d4" },
      });
      checkout.on("payment.failed", () => {
        paymentFailed = true;
        setTipState("failure");
        setTipMessage(
          "Razorpay reported a payment issue. No tip is shown as successful; you can retry.",
        );
      });
      checkout.open();
    } catch (error) {
      setTipState("failure");
      setTipMessage(
        error instanceof Error
          ? error.message
          : "Unable to start secure checkout. Please try again.",
      );
    } finally {
      tipOrderCreationStarted.current = false;
    }
  }

  return (
    <main
      className="min-h-screen bg-[#070b14] text-white"
      data-motion-profile=""
    >
      <MotionPresence
        present={Boolean(cropFile && cropPreviewUrl)}
        spatial={false}
      >
        {cropFile && cropPreviewUrl ? (
          <ProfileAvatarCropDialog
            previewUrl={cropPreviewUrl}
            uploading={busyAction === "avatar"}
            uploadError={profileError}
            onCancel={() => {
              URL.revokeObjectURL(cropPreviewUrl);
              setCropPreviewUrl(null);
              setCropFile(null);
            }}
            onSave={async (croppedFile) => {
              const saved = await onCropAvatarSave(croppedFile);
              if (saved) {
                URL.revokeObjectURL(cropPreviewUrl);
                setCropPreviewUrl(null);
                setCropFile(null);
              }
              return saved;
            }}
          />
        ) : null}
      </MotionPresence>
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-6 sm:py-10 lg:px-8">
        <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
              STUDENT PERFORMANCE
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Your preparation, at a glance.
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
              Real progress from your mock tests, study activity, and exam
              focus.
            </p>
          </div>
          <Link
            href="/exams"
            shared
            className="inline-flex min-h-10 items-center justify-center self-start rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 px-4 py-2 text-sm font-bold text-white transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 sm:self-auto"
          >
            Find a mock test{" "}
            <span className="ml-2" aria-hidden="true">
              →
            </span>
          </Link>
        </header>

        {pageError && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-2xl border border-rose-300/20 bg-rose-400/[0.06] px-4 py-3 text-sm text-rose-100 sm:flex-row sm:items-center sm:justify-between"
          >
            <span>{pageError}</span>
            <button type="button" className={buttonClass} onClick={onRetry}>
              Retry loading
            </button>
          </div>
        )}
        {success && (
          <div
            role="status"
            className="rounded-2xl border border-emerald-300/20 bg-emerald-400/[0.05] px-4 py-3 text-sm text-emerald-100"
          >
            {success}
          </div>
        )}

        <section className="relative overflow-hidden rounded-[2rem] border border-cyan-200/[0.12] bg-gradient-to-br from-[#101d2f] via-[#0b1422] to-[#0b1020] p-5 shadow-[0_24px_70px_rgba(0,0,0,0.22)] sm:p-7">
          <div className="pointer-events-none absolute -right-20 -top-32 h-72 w-72 rounded-full bg-cyan-300/[0.08] blur-3xl" />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="relative shrink-0">
              <button
                type="button"
                className="group relative grid h-24 w-24 place-items-center overflow-hidden rounded-[1.8rem] border border-white/15 bg-slate-800 text-3xl font-bold text-cyan-100 shadow-lg shadow-black/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                aria-label={
                  profileAvatarUrl
                    ? "Change profile photo"
                    : "Add profile photo"
                }
                aria-busy={busyAction === "avatar"}
                onClick={() => avatarInputRef.current?.click()}
                disabled={busyAction === "avatar"}
                style={{
                  borderRadius: "1.8rem",
                  ...(profileAvatarUrl &&
                  failedAvatarUrl !== profileAvatarUrl &&
                  loadedAvatarUrl === profileAvatarUrl
                    ? { backgroundColor: "transparent" }
                    : {}),
                }}
              >
                <span
                  className="absolute inset-0 grid place-items-center"
                  aria-hidden="true"
                >
                  {displayName.slice(0, 1).toUpperCase() || "S"}
                </span>
                {profileAvatarUrl && failedAvatarUrl !== profileAvatarUrl && (
                  <Image
                    src={profileAvatarUrl}
                    alt={`${displayName}'s profile picture`}
                    className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 motion-reduce:transition-none ${loadedAvatarUrl === profileAvatarUrl ? "opacity-100" : "opacity-100"}`}
                    width={96}
                    height={96}
                    priority
                    unoptimized
                    onLoad={() => setLoadedAvatarUrl(profileAvatarUrl)}
                    onError={() => setFailedAvatarUrl(profileAvatarUrl)}
                  />
                )}
                <span
                  className={`absolute inset-0 grid place-items-center bg-slate-950/70 text-[11px] font-semibold transition ${busyAction === "avatar" ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}
                >
                  {busyAction === "avatar" ? "Uploading…" : "Edit photo"}
                </span>
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(event) => {
                  const selectedFile = onAvatarUpload(event);
                  if (selectedFile) {
                    setCropPreviewUrl(URL.createObjectURL(selectedFile));
                    setCropFile(selectedFile);
                  }
                }}
                aria-label="Upload profile photo"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-200/75">
                YOUR STUDENT PROFILE
              </p>
              <h2 className="mt-1.5 break-words text-2xl font-bold tracking-tight text-white sm:text-3xl">
                {displayName}
              </h2>
              {profileDataLoading && !profile ? (
                <div
                  className="mt-2 space-y-2"
                  aria-label="Loading account details"
                >
                  <div className="h-4 w-44 animate-pulse rounded bg-white/[0.06]" />
                  <div className="h-3 w-32 animate-pulse rounded bg-white/[0.05]" />
                </div>
              ) : (
                <>
                  <p className="mt-1 break-all text-sm text-slate-400">
                    {profile?.email ?? "Account email unavailable"}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Member since {formatDate(profile?.memberSince)}
                  </p>
                </>
              )}
              {profileError && (
                <p role="alert" className="mt-2 text-xs text-amber-200">
                  {profileError}
                </p>
              )}
            </div>
            <button
              type="button"
              className={`${buttonClass} shrink-0`}
              onClick={onToggleNameEdit}
              disabled={busyAction === "name"}
            >
              {editingName ? "Cancel" : "Edit profile"}
            </button>
            <button
              type="button"
              className={`${buttonClass} shrink-0 border-cyan-300/20 bg-cyan-300/[0.07]`}
              onClick={() => void shareSite()}
              aria-label="Share Govt Mock Test"
              title="Share Govt Mock Test"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                className="mr-2 h-4 w-4"
              >
                <path
                  d="M7.5 10.5 12.75 7M7.5 9.5l5.25 3.5M15 6.25a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0ZM6.5 10a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Zm8.5 5.75a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Share
            </button>
          </div>
          {shareStatus && (
            <p
              className="relative mt-3 text-xs text-cyan-100"
              role="status"
              aria-live="polite"
            >
              {shareStatus}
            </p>
          )}
          {editingName && (
            <form
              onSubmit={onSaveName}
              className="relative mt-6 flex max-w-xl flex-col gap-3 border-t border-white/[0.08] pt-5 sm:flex-row sm:items-end"
            >
              <label
                htmlFor="profile-full-name"
                className="min-w-0 flex-1 text-sm font-semibold text-slate-200"
              >
                Display name
                <input
                  id="profile-full-name"
                  className={`${fieldClass} mt-2`}
                  value={fullName}
                  onChange={(event) => onFullNameChange(event.target.value)}
                  maxLength={100}
                  autoComplete="name"
                  required
                  disabled={busyAction === "name"}
                />
              </label>
              <button
                className={`${buttonClass} border-cyan-300/20 bg-cyan-300/[0.08]`}
                disabled={busyAction === "name"}
              >
                {busyAction === "name" ? "Saving…" : "Save name"}
              </button>
            </form>
          )}
        </section>

        <section aria-label="Performance snapshot">
          <div className="mb-3 flex items-end justify-between gap-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                PERFORMANCE SNAPSHOT
              </p>
              <p className="mt-1 text-sm text-slate-400">
                A quick read of your completed test record.
              </p>
            </div>
          </div>
          {profileDataLoading && !history ? (
            <div
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
              aria-label="Loading performance statistics"
            >
              {Array.from({ length: 5 }, (_, index) => (
                <div
                  key={index}
                  className="h-28 animate-pulse rounded-2xl bg-white/[0.04]"
                />
              ))}
            </div>
          ) : (
            <div
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
              data-motion-profile-stats=""
            >
              <MetricCard
                label="Tests attempted"
                value={history?.attemptedTests ?? "—"}
                note="Started test sessions"
                accent="blue"
              />
              <MetricCard
                label="Tests completed"
                value={history?.completedTests ?? "—"}
                note="Submitted mock tests"
                accent="cyan"
              />
              <MetricCard
                label="Average score"
                value={scoreMetric}
                note={
                  history?.scoreCount
                    ? `Based on ${history.scoreCount} scored tests`
                    : hasAttemptData && !hasCompletedTests
                      ? "No completed tests yet"
                      : hasCompletedTests
                        ? "Score data unavailable"
                        : "Unavailable"
                }
                accent="violet"
              />
              <MetricCard
                label="Best score"
                value={bestScoreMetric}
                note={
                  history?.scoreCount
                    ? "Highest recorded score"
                    : hasAttemptData && !hasCompletedTests
                      ? "No completed tests yet"
                      : hasCompletedTests
                        ? "Score data unavailable"
                        : "Unavailable"
                }
                accent="amber"
              />
              <MetricCard
                label="Average accuracy"
                value={accuracyMetric}
                note={
                  history?.accuracyCount
                    ? `Based on ${history.accuracyCount} accuracy results`
                    : hasAttemptData && !hasCompletedTests
                      ? "No completed tests yet"
                      : hasCompletedTests
                        ? "Accuracy data unavailable"
                        : "Unavailable"
                }
                accent="emerald"
              />
            </div>
          )}
        </section>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(290px,0.85fr)]">
          <section className={cardClass}>
            <SectionHeading
              eyebrow="PERFORMANCE ANALYTICS"
              title="Progress over time"
              detail="Recent scores and accuracy from your completed tests."
            />
            {direction && (
              <p className="mb-4 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-3 text-xs text-slate-300">
                Recent accuracy direction:{" "}
                <span
                  className={`font-semibold ${direction.direction === "up" ? "text-emerald-300" : direction.direction === "down" ? "text-amber-200" : "text-cyan-200"}`}
                >
                  {direction.direction === "up"
                    ? "Improving"
                    : direction.direction === "down"
                      ? "Declining"
                      : "Stable"}
                  {direction.direction !== "steady"
                    ? ` by ${direction.change.toFixed(1)} percentage points`
                    : ""}
                </span>
                <span className="text-slate-500">
                  {" "}
                  · latest three compared with the previous three
                </span>
              </p>
            )}
            {!direction && hasAttemptData && (
              <p className="mb-4 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-3 text-xs text-slate-400">
                Complete more tests with recorded accuracy to see your recent
                performance direction.
              </p>
            )}
            {profileDataLoading && !history ? (
              <div
                className="grid gap-3 sm:grid-cols-2"
                aria-label="Loading performance analytics"
              >
                <div className="h-48 animate-pulse rounded-2xl bg-white/[0.04]" />
                <div className="h-48 animate-pulse rounded-2xl bg-white/[0.04]" />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <TrendChart
                  title="Score trend"
                  data={scoreTrend}
                  suffix=" pts"
                  color="#67e8f9"
                  unavailable={!hasAttemptData}
                />
                <TrendChart
                  title="Accuracy trend"
                  data={accuracyTrend}
                  suffix="%"
                  color="#a78bfa"
                  unavailable={!hasAttemptData}
                />
              </div>
            )}
          </section>

          <section className={cardClass}>
            <SectionHeading
              eyebrow="STUDY RHYTHM"
              title="Consistency counts"
              detail="Based on dates when you completed or kept an active test."
            />
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-cyan-300/10 bg-cyan-300/[0.04] p-4">
                <p className="text-xs text-slate-400">Current streak</p>
                <p className="mt-2 text-3xl font-bold tabular-nums text-white">
                  {history?.studyStreak.current ?? "—"}
                  <span className="ml-1 text-sm font-medium text-slate-400">
                    days
                  </span>
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.025] p-4">
                <p className="text-xs text-slate-400">Longest streak</p>
                <p className="mt-2 text-3xl font-bold tabular-nums text-white">
                  {history?.studyStreak.longest ?? "—"}
                  <span className="ml-1 text-sm font-medium text-slate-400">
                    days
                  </span>
                </p>
              </div>
            </div>
            {profileDataLoading && !history ? (
              <div
                className="mt-5 h-24 animate-pulse rounded-xl bg-white/[0.04]"
                aria-label="Loading study rhythm"
              />
            ) : !hasAttemptData ? (
              <p className="mt-5 rounded-xl border border-dashed border-white/[0.08] p-4 text-sm leading-6 text-slate-400">
                Study activity could not be loaded. Use retry above to try
                again.
              </p>
            ) : (
              <div className="mt-5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xs font-semibold text-slate-300">
                    Last 14 days
                  </h3>
                  <span className="text-[10px] text-slate-500">India time</span>
                </div>
                <div
                  className="mt-3 grid grid-cols-7 gap-2 sm:grid-cols-14"
                  aria-label="Study activity over the last 14 days"
                >
                  {activities.map((day) => (
                    <span
                      key={day.date}
                      title={`${formatDate(day.date)}: ${day.attempts} ${day.attempts === 1 ? "attempt" : "attempts"}`}
                      role="img"
                      aria-label={`${formatDate(day.date)}: ${day.attempts} ${day.attempts === 1 ? "attempt" : "attempts"}`}
                      className={`aspect-square rounded-md border ${day.attempts > 2 ? "border-emerald-200/20 bg-emerald-300/70" : day.attempts === 2 ? "border-emerald-200/15 bg-emerald-300/45" : day.attempts === 1 ? "border-emerald-200/10 bg-emerald-300/25" : "border-white/[0.05] bg-white/[0.035]"}`}
                    />
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between text-[10px] text-slate-500">
                  <span>
                    {activities[0] ? formatDate(activities[0].date) : ""}
                  </span>
                  <span>
                    {activities.at(-1)
                      ? formatDate(activities.at(-1)?.date)
                      : ""}
                  </span>
                </div>
                {(history?.attemptedTests ?? 0) === 0 && (
                  <p className="mt-3 text-xs leading-5 text-slate-500">
                    Your activity calendar will fill in as you start mock tests.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <section className={cardClass}>
            <SectionHeading
              eyebrow="EXAM FOCUS"
              title="Your preparation targets"
              detail="Keep the exams you are working toward in one place."
            />
            {examDataLoading ? (
              <div className="space-y-2" aria-label="Loading exam focus">
                <div className="h-16 animate-pulse rounded-2xl bg-white/[0.04]" />
                <div className="h-16 animate-pulse rounded-2xl bg-white/[0.04]" />
              </div>
            ) : selectedExams.length > 0 ? (
              <div className="space-y-2">
                {selectedExams.map((exam, index) => (
                  <div
                    key={exam.id}
                    className={`flex items-center gap-3 rounded-2xl border p-3.5 ${index === 0 ? "border-cyan-300/15 bg-cyan-300/[0.04]" : "border-white/[0.06] bg-white/[0.02]"}`}
                  >
                    <span
                      aria-hidden="true"
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/[0.05] text-xs font-bold text-cyan-100"
                    >
                      {index === 0 ? "01" : String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1">
                      {index === 0 && (
                        <p className="text-[9px] font-bold uppercase tracking-[0.15em] text-cyan-300/75">
                          PREPARING FOR
                        </p>
                      )}
                      <p className="mt-0.5 truncate text-sm font-semibold text-white">
                        {exam.name}
                      </p>
                      <p className="text-xs text-slate-500">{exam.groupName}</p>
                    </div>
                    <button
                      type="button"
                      className="rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-400 transition hover:bg-rose-300/10 hover:text-rose-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                      onClick={() => onRemoveExam(exam.id)}
                      disabled={busyAction === `exam-${exam.id}`}
                    >
                      {busyAction === `exam-${exam.id}`
                        ? "Removing…"
                        : "Remove"}
                    </button>
                  </div>
                ))}
              </div>
            ) : selectedExamCount > 0 ? (
              <p className="rounded-xl border border-amber-300/10 bg-amber-300/[0.025] p-4 text-sm leading-6 text-slate-300">
                Your selected exam details could not be loaded from the
                catalogue.
              </p>
            ) : examsError ? (
              <p className="rounded-xl border border-amber-300/10 bg-amber-300/[0.025] p-4 text-sm leading-6 text-slate-300">
                Your exam focus could not be loaded. Retry to check your saved
                selection.
              </p>
            ) : (
              <p className="rounded-xl border border-dashed border-white/[0.08] p-4 text-sm leading-6 text-slate-400">
                Choose an exam to make your preparation focus visible here.
              </p>
            )}
            {examsError && (
              <p role="alert" className="mt-3 text-xs text-amber-200">
                {examsError}
              </p>
            )}
            <form
              onSubmit={onAddExam}
              className="mt-4 flex flex-col gap-2 sm:flex-row"
            >
              <label htmlFor="profile-select-exam" className="sr-only">
                Choose an exam to add
              </label>
              <select
                id="profile-select-exam"
                className={fieldClass}
                value={selectedExamId}
                onChange={(event) => onSelectedExamChange(event.target.value)}
                disabled={Boolean(examsError) || busyAction === "exam"}
              >
                <option value="">Add an exam to your focus</option>
                {exams
                  .filter(
                    (exam) =>
                      !selectedExams.some(
                        (selected) => selected.id === exam.id,
                      ),
                  )
                  .map((exam) => (
                    <option value={exam.id} key={exam.id}>
                      {exam.groupName} · {exam.name}
                    </option>
                  ))}
              </select>
              <button
                type="submit"
                className={buttonClass}
                disabled={
                  !selectedExamId ||
                  Boolean(examsError) ||
                  busyAction === "exam"
                }
              >
                {busyAction === "exam" ? "Adding…" : "Add exam"}
              </button>
            </form>
            {examsError && (
              <button
                type="button"
                className="mt-3 text-xs font-semibold text-cyan-200 underline underline-offset-4"
                onClick={onRetry}
              >
                Retry exam data
              </button>
            )}
            <Link
              href="/exams"
              shared
              className="mt-4 inline-flex text-xs font-semibold text-cyan-200 hover:text-cyan-100"
            >
              Explore the exam catalogue{" "}
              <span className="ml-1" aria-hidden="true">
                →
              </span>
            </Link>
          </section>

          <section className={cardClass}>
            <SectionHeading
              eyebrow="MILESTONES"
              title="Achievements"
              detail="Earned only from your recorded test results and study activity."
            />
            {profileDataLoading && !history ? (
              <div
                className="grid gap-2 sm:grid-cols-2"
                aria-label="Loading achievements"
              >
                {Array.from({ length: 4 }, (_, index) => (
                  <div
                    key={index}
                    className="h-14 animate-pulse rounded-xl bg-white/[0.04]"
                  />
                ))}
              </div>
            ) : history ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {achievements.map((achievement) => (
                  <Achievement key={achievement.title} {...achievement} />
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed border-white/[0.08] p-4 text-sm leading-6 text-slate-400">
                Achievements are unavailable until your test history loads.
              </p>
            )}
          </section>
        </div>

        <section className={cardClass}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <SectionHeading
              eyebrow="RECENT TEST ACTIVITY"
              title="Your recent tests"
              detail="Started sessions and submitted results from your account."
            />
            <Link
              href="/dashboard"
              className="mb-5 inline-flex min-h-9 items-center text-xs font-semibold text-cyan-200 hover:text-cyan-100"
            >
              View all attempts{" "}
              <span className="ml-1" aria-hidden="true">
                →
              </span>
            </Link>
          </div>
          {profileDataLoading && !history ? (
            <div
              className="space-y-3"
              aria-label="Loading recent test activity"
            >
              {Array.from({ length: 3 }, (_, index) => (
                <div
                  key={index}
                  className="h-16 animate-pulse rounded-xl bg-white/[0.04]"
                />
              ))}
            </div>
          ) : recentActivity.length > 0 ? (
            <div className="divide-y divide-white/[0.06]">
              {recentActivity.slice(0, 5).map((attempt, index) => {
                const identity = attempt.testSlug
                  ? getExamFromTestSlug(attempt.testSlug)
                  : null;
                const examName = identity
                  ? getExamConfiguration(identity.examSlug).name
                  : null;
                const isCompleted = attempt.status === "completed";
                const resultHref =
                  attempt.canViewResult && identity && attempt.submissionKey
                    ? `/test/${identity.examSlug}/${identity.mockId}/result?submissionKey=${encodeURIComponent(attempt.submissionKey)}`
                    : null;
                return (
                  <article
                    key={attempt.id}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center"
                  >
                    <span
                      aria-hidden="true"
                      className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/[0.04] text-xs font-bold text-slate-400 sm:grid"
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold text-white">
                        {attempt.testTitle}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500">
                        {examName ? `${examName} · ` : ""}
                        {formatDate(attempt.activityAt)} ·{" "}
                        {isCompleted
                          ? "Completed"
                          : attempt.status === "abandoned"
                            ? "Abandoned"
                            : attempt.status === "in_progress"
                              ? "In progress"
                              : attempt.status.replaceAll("_", " ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 sm:gap-6">
                      <div>
                        <p className="text-[9px] uppercase tracking-wider text-slate-500">
                          Score
                        </p>
                        <p className="mt-0.5 text-sm font-bold tabular-nums text-cyan-100">
                          {formatMetric(attempt.score)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[9px] uppercase tracking-wider text-slate-500">
                          Accuracy
                        </p>
                        <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-200">
                          {formatMetric(attempt.accuracy, "%")}
                        </p>
                      </div>
                      {resultHref && (
                        <Link
                          href={resultHref}
                          className={`${buttonClass} min-h-9 px-3 text-xs`}
                        >
                          View result
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : pageError ? (
            <p className="rounded-xl border border-dashed border-white/[0.08] p-5 text-sm text-slate-400">
              Results could not be loaded. Use retry above to try again.
            </p>
          ) : (
            <div className="rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.015] px-5 py-8 text-center">
              <p className="text-sm font-semibold text-slate-200">
                Your results start with your next test.
              </p>
              <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-slate-500">
                Complete a mock test and your score, accuracy, and result link
                will appear here.
              </p>
              <Link
                href="/exams"
                className="mt-4 inline-flex text-xs font-semibold text-cyan-200 hover:text-cyan-100"
              >
                Explore exams →
              </Link>
            </div>
          )}
        </section>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
          <section className={cardClass}>
            <div className="flex items-start justify-between gap-4">
              <SectionHeading
                eyebrow="SAVED FOR LATER"
                title="Saved questions"
                detail="Quick references to questions from tests you can access."
              />
              <span className="rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1 text-xs font-semibold tabular-nums text-slate-300">
                {savedQuestionCount === null
                  ? "Saved"
                  : `${savedQuestionCount} saved`}
              </span>
            </div>
            {savedQuestionsLoading ? (
              <div className="space-y-2" aria-label="Loading saved questions">
                <div className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />
                <div className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />
              </div>
            ) : savedQuestionsError ? (
              <div
                role="alert"
                className="rounded-xl border border-amber-300/15 bg-amber-300/[0.04] p-4 text-sm text-amber-100"
              >
                {savedQuestionsError}
                <button
                  type="button"
                  className="ml-2 font-semibold underline underline-offset-4"
                  onClick={onRetry}
                >
                  Retry
                </button>
              </div>
            ) : savedQuestions.length > 0 ? (
              <div className="space-y-3">
                {savedQuestions.map((question) => {
                  const identity = getExamFromTestSlug(question.testSlug);
                  const testHref = identity
                    ? `/test/${identity.examSlug}/${identity.mockId}/instructions`
                    : null;
                  const correctAnswer = getCorrectAnswer(
                    question.correctOption,
                    question.options,
                  );
                  return (
                    <article
                      key={question.savedId}
                      className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-200">
                            {question.testTitle}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-500">
                            Question {question.questionNumber ?? "—"}
                            {question.section ? ` · ${question.section}` : ""} ·
                            Saved {formatDate(question.savedAt)}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {testHref && (
                            <Link
                              href={testHref}
                              className="rounded-lg px-2 py-2 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-300/[0.06]"
                            >
                              Open test
                            </Link>
                          )}
                          <button
                            type="button"
                            className="rounded-lg px-2 py-2 text-[10px] font-semibold text-slate-500 hover:bg-rose-300/10 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-50"
                            onClick={() =>
                              onRemoveSavedQuestion(question.savedId)
                            }
                            disabled={
                              busyAction === `saved-${question.savedId}`
                            }
                          >
                            {busyAction === `saved-${question.savedId}`
                              ? "Removing…"
                              : "Remove"}
                          </button>
                        </div>
                      </div>
                      <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-100">
                        {question.questionText}
                      </p>
                      <ol className="mt-3 space-y-1.5">
                        {question.options.map((option, index) =>
                          option ? (
                            <li
                              key={`${question.savedId}-option-${index}`}
                              className="text-xs leading-5 text-slate-300"
                            >
                              <span className="mr-2 font-semibold text-slate-500">
                                {String.fromCharCode(65 + index)}.
                              </span>
                              {option}
                            </li>
                          ) : null,
                        )}
                      </ol>
                      {correctAnswer && (
                        <p className="mt-3 text-xs font-semibold text-emerald-200">
                          Correct answer: {correctAnswer}
                        </p>
                      )}
                      {question.explanation && (
                        <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-slate-400">
                          {question.explanation}
                        </p>
                      )}
                    </article>
                  );
                })}
                {savedQuestionCount !== null &&
                  savedQuestionCount > savedQuestions.length && (
                    <p className="text-[10px] text-slate-500">
                      Some saved questions belong to tests that are unpublished
                      or no longer accessible.
                    </p>
                  )}
              </div>
            ) : (savedQuestionCount ?? 0) > 0 ? (
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.015] p-4">
                <p className="text-sm text-slate-300">
                  Saved references exist, but none are currently available to
                  open.
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  The linked test may no longer be published or accessible to
                  this account.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/[0.08] p-4">
                <p className="text-sm text-slate-300">
                  You haven&apos;t saved any questions yet.
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  You can save questions while taking a mock test, then review
                  them here.
                </p>
              </div>
            )}
          </section>

          <section className={cardClass}>
            <SectionHeading
              eyebrow="PREMIUM"
              title="Membership"
              detail="Manage access to Premium mock tests."
            />
            {membershipLoading ? (
              <div
                className="space-y-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4"
                aria-label="Loading Premium membership"
              >
                <div className="h-4 w-28 animate-pulse rounded bg-white/[0.07]" />
                <div className="h-6 w-40 animate-pulse rounded bg-white/[0.07]" />
                <div className="h-4 w-52 max-w-full animate-pulse rounded bg-white/[0.05]" />
                <div className="h-10 w-36 animate-pulse rounded-xl bg-white/[0.05]" />
              </div>
            ) : membershipError ? (
              <div
                role="alert"
                className="rounded-2xl border border-amber-300/15 bg-amber-300/[0.04] p-4"
              >
                <p className="text-sm text-amber-100">
                  Premium information couldn&apos;t be loaded.
                </p>
                <button
                  type="button"
                  className="mt-3 text-xs font-semibold text-cyan-200 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                  onClick={onRetry}
                >
                  Retry
                </button>
              </div>
            ) : membership?.isPremium ? (
              <div className="rounded-2xl border border-amber-200/15 bg-gradient-to-br from-amber-300/[0.07] to-white/[0.02] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 rounded-full border border-amber-200/20 bg-amber-200/[0.07] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-amber-100">
                    <span aria-hidden="true">✦</span>
                    Premium Active
                  </span>
                  {membership.subscriptionStatus && (
                    <span className="rounded-full border border-white/[0.08] bg-black/10 px-2.5 py-1 text-[10px] font-medium capitalize text-slate-300">
                      {membership.subscriptionStatus === "cancelled" ||
                      membership.subscriptionStatus === "canceled"
                        ? "Cancelled · access active"
                        : membership.subscriptionStatus}
                    </span>
                  )}
                </div>
                <h3 className="mt-3 break-words text-lg font-bold text-white">
                  {membership.planName ?? "Premium plan"}
                </h3>
                <p className="mt-1 text-xs leading-5 text-slate-300">
                  Your Premium access is active.
                </p>
                <dl className="mt-3 grid gap-2 border-t border-white/[0.08] pt-3 text-xs sm:grid-cols-2">
                  {membership.startsAt && (
                    <div className="min-w-0">
                      <dt className="text-slate-500">Started</dt>
                      <dd className="mt-0.5 break-words font-medium text-slate-200">
                        {formatDate(membership.startsAt)}
                      </dd>
                    </div>
                  )}
                  <div className="min-w-0">
                    <dt className="text-slate-500">
                      {membership.subscriptionStatus === "cancelled" ||
                      membership.subscriptionStatus === "canceled"
                        ? "Access until"
                        : "Valid until"}
                    </dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-200">
                      {membership.expiresAt
                        ? formatDate(membership.expiresAt)
                        : "No expiry date"}
                    </dd>
                  </div>
                </dl>
                <Link
                  href="/subscription"
                  shared
                  className="mt-4 inline-flex min-h-10 w-full items-center justify-center rounded-xl border border-amber-100/20 bg-amber-100/[0.09] px-4 py-2 text-sm font-semibold text-amber-50 transition hover:border-amber-100/35 hover:bg-amber-100/[0.14] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 sm:w-auto"
                >
                  Manage Premium
                </Link>
              </div>
            ) : (
              <div className="rounded-2xl border border-cyan-200/12 bg-cyan-300/[0.035] p-4">
                <span className="inline-flex items-center gap-2 rounded-full border border-cyan-200/15 bg-cyan-200/[0.05] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-cyan-100">
                  <span aria-hidden="true">✦</span>
                  Premium access
                </span>
                <h3 className="mt-3 text-lg font-bold text-white">
                  Upgrade to Premium
                </h3>
                <p className="mt-1 text-xs leading-5 text-slate-300">
                  Unlock Premium mock tests and additional features.
                </p>
                <Link
                  href="/subscription"
                  shared
                  className="mt-4 inline-flex min-h-10 w-full items-center justify-center rounded-xl border border-cyan-200/20 bg-cyan-200/[0.08] px-4 py-2 text-sm font-semibold text-cyan-50 transition hover:border-cyan-200/35 hover:bg-cyan-200/[0.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200 sm:w-auto"
                >
                  Upgrade to Premium
                </Link>
              </div>
            )}
            <div className="mt-6 border-t border-white/[0.07] pt-5">
              <SectionHeading
                eyebrow="ACCOUNT"
                title="Account information"
                detail="Your account details and essential actions."
              />
            </div>
            <dl className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-white/[0.015] px-3">
              <div className="flex items-start justify-between gap-4 py-3">
                <dt className="text-xs text-slate-500">Email</dt>
                <dd className="max-w-[65%] break-all text-right text-xs font-medium text-slate-200">
                  {profile?.email ?? "Unavailable"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-xs text-slate-500">Member since</dt>
                <dd className="text-right text-xs font-medium text-slate-200">
                  {formatDate(profile?.memberSince)}
                </dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-rose-300/15 bg-rose-300/[0.04] px-4 py-2 text-sm font-semibold text-rose-100 transition hover:bg-rose-300/[0.09] focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-200 disabled:opacity-50"
                onClick={onSignOut}
                disabled={busyAction === "signout"}
              >
                {busyAction === "signout" ? "Signing out…" : "Sign out"}
              </button>
            </div>
          </section>
        </div>

        <section className={cardClass}>
          <SectionHeading
            eyebrow="COMMUNITY"
            title="Help us improve"
            detail="Your feedback helps us make exam preparation more useful for everyone."
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              className="flex min-h-24 items-center gap-3 rounded-2xl border border-cyan-200/10 bg-cyan-300/[0.035] p-4 text-left transition hover:border-cyan-200/20 hover:bg-cyan-300/[0.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200"
              aria-expanded={activeProfileOption === "feedback"}
              onClick={() => {
                setActiveProfileOption((current) =>
                  current === "feedback" ? null : "feedback",
                );
                setFeedbackError("");
              }}
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-cyan-200/10 bg-cyan-200/[0.06] text-cyan-100" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
                  <path d="M5 5.75h14v10.5H9l-4 3v-13.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
                  <path d="M8.5 9.5h7M8.5 12.5h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-slate-100">Give Feedback</span>
                <span className="mt-1 block text-xs leading-5 text-slate-400">Share an idea, report an issue, or tell us how we&apos;re doing.</span>
              </span>
              <span className="text-slate-500" aria-hidden="true">→</span>
            </button>

            <button
              type="button"
              className="flex min-h-24 items-center gap-3 rounded-2xl border border-amber-200/10 bg-amber-300/[0.025] p-4 text-left transition hover:border-amber-200/20 hover:bg-amber-300/[0.05] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200"
              aria-expanded={activeProfileOption === "tip"}
              disabled={["creating", "checkout", "verifying"].includes(tipState)}
              onClick={() => setActiveProfileOption((current) =>
                current === "tip" ? null : "tip",
              )}
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-amber-200/10 bg-amber-200/[0.06] text-amber-100" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
                  <path d="M12 3.75v16.5M17.25 7.5h-7.5a3 3 0 0 0 0 6h4.5a3 3 0 0 1 0 6h-7.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-slate-100">Support / Tip</span>
                <span className="mt-1 block text-xs leading-5 text-slate-400">Enjoying the platform? Support the project with a voluntary tip.</span>
              </span>
              <span className="text-slate-500" aria-hidden="true">→</span>
            </button>
          </div>

          {activeProfileOption === "feedback" && (
            <div className="mt-5 rounded-2xl border border-white/[0.07] bg-black/10 p-4 sm:p-5">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-white">Give Feedback</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-400">Your message is sent privately to our support team.</p>
                </div>
                <button
                  type="button"
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-400 hover:bg-white/[0.05] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                  onClick={() => setActiveProfileOption(null)}
                >
                  Close
                </button>
              </div>

              {feedbackSuccess && (
                <p role="status" aria-live="polite" className="mb-4 rounded-xl border border-emerald-300/15 bg-emerald-300/[0.05] px-3.5 py-3 text-xs leading-5 text-emerald-100">
                  {feedbackSuccess}
                </p>
              )}
              {feedbackError && (
                <p role="alert" className="mb-4 rounded-xl border border-rose-300/15 bg-rose-300/[0.05] px-3.5 py-3 text-xs leading-5 text-rose-100">
                  {feedbackError}
                </p>
              )}

              <form className="grid gap-4" onSubmit={(event) => void handleFeedbackSubmit(event)}>
                <label htmlFor="profile-feedback-category" className="grid gap-2 text-xs font-semibold text-slate-300">
                  Category
                  <select
                    id="profile-feedback-category"
                    className={fieldClass}
                    value={feedbackCategory}
                    onChange={(event) => setFeedbackCategory(event.target.value as FeedbackCategory)}
                    disabled={busyAction === "feedback"}
                  >
                    {FEEDBACK_CATEGORIES.map((category) => (
                      <option key={category} value={category} className="bg-[#0b1220]">
                        {category}
                      </option>
                    ))}
                  </select>
                </label>

                <label htmlFor="profile-feedback-message" className="grid gap-2 text-xs font-semibold text-slate-300">
                  Message
                  <textarea
                    id="profile-feedback-message"
                    className="min-h-32 w-full resize-y rounded-xl border border-white/10 bg-[#070d18] px-3.5 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-300/50 focus:ring-2 focus:ring-cyan-300/10 disabled:opacity-60"
                    placeholder="Tell us what you think..."
                    value={feedbackMessage}
                    onChange={(event) => setFeedbackMessage(event.target.value)}
                    maxLength={5000}
                    required
                    disabled={busyAction === "feedback"}
                    aria-describedby="profile-feedback-count"
                  />
                  <span id="profile-feedback-count" className="text-right text-[10px] font-normal text-slate-500">
                    {feedbackMessage.length}/5000
                  </span>
                </label>

                <fieldset>
                  <legend className="text-xs font-semibold text-slate-300">Rating <span className="font-normal text-slate-500">(optional)</span></legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[1, 2, 3, 4, 5].map((rating) => (
                      <button
                        key={rating}
                        type="button"
                        className={`min-h-10 min-w-10 rounded-xl border px-3 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${feedbackRating === rating ? "border-cyan-200/35 bg-cyan-200/[0.12] text-cyan-100" : "border-white/[0.08] bg-white/[0.025] text-slate-400 hover:border-white/15 hover:text-slate-200"}`}
                        aria-pressed={feedbackRating === rating}
                        aria-label={`${rating} out of 5`}
                        disabled={busyAction === "feedback"}
                        onClick={() => setFeedbackRating((current) => current === rating ? null : rating)}
                      >
                        {rating}
                      </button>
                    ))}
                    {feedbackRating !== null && (
                      <button
                        type="button"
                        className="min-h-10 rounded-xl px-2 text-xs font-medium text-slate-500 hover:text-slate-300"
                        onClick={() => setFeedbackRating(null)}
                        disabled={busyAction === "feedback"}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </fieldset>

                <button
                  type="submit"
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-cyan-200/20 bg-cyan-200/[0.09] px-4 py-2 text-sm font-semibold text-cyan-50 transition hover:border-cyan-200/35 hover:bg-cyan-200/[0.14] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50 sm:w-fit"
                  disabled={busyAction === "feedback"}
                >
                  {busyAction === "feedback" ? "Submitting…" : "Submit Feedback"}
                </button>
              </form>
            </div>
          )}

          {activeProfileOption === "tip" && (
            <div className="mt-5 rounded-2xl border border-amber-200/[0.08] bg-black/10 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-white">Support this project</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    Enjoying the platform? You can support the project with a small tip.
                  </p>
                </div>
                <button
                  type="button"
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-400 hover:bg-white/[0.05] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 disabled:opacity-50"
                  onClick={() => setActiveProfileOption(null)}
                  disabled={["creating", "checkout", "verifying"].includes(tipState)}
                >
                  Close
                </button>
              </div>

              {tipState !== "success" && (
                <>
                  <fieldset className="mt-4" disabled={["creating", "checkout", "verifying"].includes(tipState)}>
                    <legend className="text-xs font-semibold text-slate-300">Choose an amount · INR</legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {["20", "50", "100", "custom"].map((amount) => (
                        <button
                          key={amount}
                          type="button"
                          className={`min-h-10 rounded-xl border px-4 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 ${tipAmount === amount ? "border-amber-200/30 bg-amber-200/[0.1] text-amber-100" : "border-white/[0.08] bg-white/[0.025] text-slate-400 hover:border-white/15 hover:text-slate-200"}`}
                          aria-pressed={tipAmount === amount}
                          onClick={() => {
                            setTipAmount(amount);
                            setTipState("idle");
                            setTipMessage("");
                          }}
                        >
                          {amount === "custom" ? "Custom" : `₹${amount}`}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  {tipAmount === "custom" && (
                    <label htmlFor="profile-tip-custom-amount" className="mt-4 grid max-w-xs gap-2 text-xs font-semibold text-slate-300">
                      Custom amount (₹20 minimum)
                      <input
                        id="profile-tip-custom-amount"
                        type="number"
                        min="20"
                        max="100000"
                        step="1"
                        inputMode="numeric"
                        className={fieldClass}
                        placeholder="Enter a whole amount"
                        value={customTipAmount}
                        onChange={(event) => {
                          setCustomTipAmount(event.target.value);
                          if (tipState === "failure" || tipState === "cancelled") {
                            setTipState("idle");
                            setTipMessage("");
                          }
                        }}
                        disabled={["creating", "checkout", "verifying"].includes(tipState)}
                      />
                    </label>
                  )}
                  {tipState === "creating" || tipState === "checkout" || tipState === "verifying" ? (
                    <p className="mt-4 rounded-xl border border-cyan-200/10 bg-cyan-200/[0.035] px-3.5 py-3 text-xs leading-5 text-cyan-100/90" role="status" aria-live="polite">
                      {tipMessage}
                    </p>
                  ) : (tipState === "failure" || tipState === "cancelled") ? (
                    <p className="mt-4 rounded-xl border border-amber-200/10 bg-amber-200/[0.035] px-3.5 py-3 text-xs leading-5 text-amber-100/90" role="status" aria-live="polite">
                      {tipMessage}
                    </p>
                  ) : (
                    <p className="mt-4 text-xs leading-5 text-slate-500">
                      Optional. Secure payment is verified by our server before it is marked complete.
                    </p>
                  )}
                  <button
                    type="button"
                    className="mt-4 inline-flex min-h-10 w-full items-center justify-center rounded-xl border border-amber-200/20 bg-amber-200/[0.08] px-4 py-2 text-sm font-semibold text-amber-50 transition hover:border-amber-200/35 hover:bg-amber-200/[0.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 disabled:cursor-not-allowed disabled:opacity-50 sm:w-fit"
                    onClick={() => void startTipCheckout()}
                    disabled={["creating", "checkout", "verifying"].includes(tipState)}
                  >
                    {tipState === "creating"
                      ? "Creating secure order…"
                      : tipState === "verifying"
                        ? "Verifying payment…"
                        : "Continue to secure checkout"}
                  </button>
                </>
              )}
              {tipState === "success" && (
                <div className="mt-4 rounded-xl border border-emerald-300/15 bg-emerald-300/[0.05] px-3.5 py-3" role="status" aria-live="polite">
                  <p className="text-sm font-semibold text-emerald-100">Tip verified successfully</p>
                  <p className="mt-1 text-xs leading-5 text-emerald-100/75">{tipMessage}</p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

export function ProfileDashboardSkeleton() {
  return (
    <main className="min-h-screen bg-[#070b14] text-white">
      <div
        className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8"
        aria-busy="true"
        aria-label="Loading student dashboard"
      >
        <div className="h-20 animate-pulse rounded-2xl bg-white/[0.04]" />
        <div className="h-44 animate-pulse rounded-[2rem] bg-white/[0.05]" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, index) => (
            <div
              key={index}
              className="h-28 animate-pulse rounded-2xl bg-white/[0.04]"
            />
          ))}
        </div>
        <div className="grid gap-5 lg:grid-cols-[1.65fr_0.85fr]">
          <div className="h-80 animate-pulse rounded-[1.75rem] bg-white/[0.04]" />
          <div className="h-80 animate-pulse rounded-[1.75rem] bg-white/[0.04]" />
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="h-72 animate-pulse rounded-[1.75rem] bg-white/[0.04]" />
          <div className="h-72 animate-pulse rounded-[1.75rem] bg-white/[0.04]" />
        </div>
        <section
          className="rounded-[1.75rem] border border-white/[0.08] bg-[#0b1220]/90 p-5"
          aria-label="Loading recent test activity"
        >
          <div className="mb-5 h-5 w-48 animate-pulse rounded bg-white/[0.05]" />
          <div className="space-y-3">
            {Array.from({ length: 3 }, (_, index) => (
              <div
                key={index}
                className="h-14 animate-pulse rounded-xl bg-white/[0.04]"
              />
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
