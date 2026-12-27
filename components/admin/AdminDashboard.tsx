"use client";

import Link from "@/components/MotionLink";
import { useEffect, useMemo, useState } from "react";
import {
  formatNetworkErrorMessage,
  isAbortError,
  resilientFetch,
} from "@/lib/network-resilience";
import {
  AdminBadge,
  AdminCard,
  AdminErrorState,
  AdminLinkButton,
  AdminLoadingState,
  AdminPageHeader,
  AdminStatCard,
} from "@/components/admin/AdminUI";
import styles from "@/components/admin/AdminDashboard.module.css";

type Overview = {
  role: string;
  metrics: {
    students: number;
    exams: number;
    tests: number;
    questions: number;
    attempts: number;
    completedAttempts?: number;
    abandonedAttempts?: number;
    revenue: number;
    activeSubscriptions: number;
    openTickets: number;
    descriptiveSubmissions: number;
  };
  revenueIsLimited: boolean;
};

const metricItems = [
  { key: "students", label: "Registered students", hint: "Profiles in the platform", icon: "◎" },
  { key: "exams", label: "Exam catalogue", hint: "Exam and category entries", icon: "▤" },
  { key: "tests", label: "Mock tests", hint: "Configured test papers", icon: "▣" },
  { key: "questions", label: "Question bank", hint: "Available question records", icon: "≡" },
  { key: "attempts", label: "Test attempts", hint: "Recorded student attempts", icon: "◷" },
  { key: "activeSubscriptions", label: "Active subscriptions", hint: "Currently active plans", icon: "✦" },
  { key: "openTickets", label: "Open support tickets", hint: "Open and in-progress requests", icon: "◌" },
  { key: "descriptiveSubmissions", label: "Answer submissions", hint: "Descriptive responses awaiting workflow", icon: "✎" },
] as const;

const modules: { title: string; description: string; icon: string; status: "Coming next" | "Available"; href?: string }[] = [
  { title: "Student management", description: "Profiles, account status and student activity", icon: "◎", status: "Available", href: "/admin/students" },
  { title: "Exam catalogue", description: "Exam groups, subjects, topics and syllabus", icon: "▤", status: "Available", href: "/admin/exams" },
  { title: "Test management", description: "Mock tests, PYQs, publishing and scoring", icon: "▣", status: "Available", href: "/admin/tests" },
  { title: "Question bank", description: "Questions, explanations and topic mapping", icon: "≡", status: "Available", href: "/admin/questions" },
  { title: "Results & analytics", description: "Performance, accuracy and time analysis", icon: "⌁", status: "Available", href: "/admin/results" },
  { title: "Premium & payments", description: "Orders, subscriptions and entitlements", icon: "✦", status: "Available" , href: "/admin/verification"},
  { title: "Referrals & wallets", description: "Reward pools, coupons, ledgers and compliance holds", icon: "◈", status: "Available", href: "/admin/referrals" },
  { title: "Answer checking", description: "Descriptive submissions and review queue", icon: "✎", status: "Available", href: "/admin/answers" },
  { title: "Support centre", description: "Student queries, assignments and replies", icon: "◌", status: "Available", href: "/admin/support" },
  { title: "Admin & permissions", description: "Super Admin, Admin and Moderator access", icon: "⚿", status: "Available", href: "/admin/roles" },
  { title: "Audit history", description: "Administrative actions and security trail", icon: "◷", status: "Available", href: "/admin/audit" },
];

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-IN").format(value);
}

export default function AdminDashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function loadOverview() {
      try {
        const response = await resilientFetch("/api/admin/overview", {
          cache: "no-store",
          signal: controller.signal,
          timeoutMs: 15_000,
          retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
        });
        const result = await response.json();
        if (!response.ok) {
          setError(typeof result.error === "string" ? result.error : "Unable to load admin overview.");
          return;
        }
        setData(result as Overview);
      } catch (loadError) {
        if (!controller.signal.aborted && !isAbortError(loadError)) {
          setError(
            formatNetworkErrorMessage(
              loadError,
              "Unable to connect to the admin overview.",
            ),
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadOverview();
    return () => controller.abort();
  }, []);

  const isModerator = data?.role === "moderator";
  const visibleMetricItems = metricItems.filter((item) =>
    !isModerator || item.key !== "activeSubscriptions",
  );
  const visibleModules = modules.filter((module) => {
    if (data?.role === "super_admin") return true;
    if (module.title === "Admin & permissions") return false;
    if (isModerator) return ["Student management", "Results & analytics", "Answer checking", "Support centre"].includes(module.title);
    return true;
  });

  const totalContent = useMemo(() => {
    if (!data) return 0;
    return data.metrics.exams + data.metrics.tests + data.metrics.questions;
  }, [data]);

  return (
    <main className={styles.dashboard}>
      <AdminPageHeader
        eyebrow="Platform operations"
        title="Admin overview"
        description="A clear view of platform activity and the tools available to your role."
        actions={
          <AdminBadge tone="info">
            {data?.role?.replace("_", " ") ?? "Admin access"}
          </AdminBadge>
        }
      />

      {loading && (
        <AdminLoadingState
          title="Loading workspace overview"
          detail="Fetching the latest metrics from the admin service."
        />
      )}
      {!loading && error && (
        <AdminErrorState
          detail={error}
          title="Admin overview unavailable"
        />
      )}

      {!loading && !error && data && (
        <>
          <section
            aria-label="Platform metrics"
            className={styles.metricsGrid}
          >
            {visibleMetricItems.map((item) => (
              <AdminStatCard
                hint={
                  item.key === "attempts"
                    ? `${formatNumber(data.metrics.completedAttempts ?? data.metrics.attempts)} completed · ${formatNumber(data.metrics.abandonedAttempts ?? 0)} abandoned`
                    : item.hint
                }
                icon={item.icon}
                key={item.key}
                label={item.label}
                value={formatNumber(data.metrics[item.key])}
              />
            ))}
          </section>

          <section className={styles.overviewGrid}>
            <AdminCard
              description="Live records across the exam catalogue."
              title="Content inventory"
            >
              <div className={styles.inventorySummary}>
                <span>{formatNumber(totalContent)} catalogue records</span>
              </div>
              <div className={styles.inventoryList}>
                {[
                  { label: "Exams", value: data.metrics.exams },
                  { label: "Tests", value: data.metrics.tests },
                  { label: "Questions", value: data.metrics.questions },
                ].map((item) => (
                  <div className={styles.inventoryItem} key={item.label}>
                    <div className={styles.inventoryLabel}>
                      <span>{item.label}</span>
                      <strong>{formatNumber(item.value)}</strong>
                    </div>
                    <div className={styles.inventoryTrack}>
                      <span
                        className={styles.inventoryFill}
                        style={{
                          width: `${totalContent ? Math.max(3, (item.value / totalContent) * 100) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </AdminCard>

            {!isModerator && (
              <AdminCard
                description={
                  data.revenueIsLimited
                    ? "Based on the first 1,000 paid order records."
                    : "Sum of payment orders recorded with paid status."
                }
                title="Premium overview"
              >
                <p className={styles.revenueValue}>
                  {new Intl.NumberFormat("en-IN", {
                    style: "currency",
                    currency: "INR",
                    maximumFractionDigits: 0,
                  }).format(data.metrics.revenue)}
                </p>
                <div className={styles.subscriptionSummary}>
                  <span>Active subscriptions</span>
                  <strong>{formatNumber(data.metrics.activeSubscriptions)}</strong>
                </div>
                <AdminLinkButton
                  className={styles.paymentLink}
                  href="/admin/verification"
                  variant="primary"
                >
                  Open payment verification <span aria-hidden="true">→</span>
                </AdminLinkButton>
              </AdminCard>
            )}
          </section>

          <AdminCard
            description="Shortcuts are limited to modules enabled for your role."
            title="Management modules"
          >
            <div className={styles.modulesGrid}>
              {visibleModules.map((module) => (
                <Link
                  className={styles.moduleLink}
                  href={module.href ?? "/admin"}
                  key={module.title}
                >
                  <span className={styles.moduleIcon}>{module.icon}</span>
                  <span className={styles.moduleCopy}>
                    <span className={styles.moduleTitle}>{module.title}</span>
                    <span className={styles.moduleDescription}>
                      {module.description}
                    </span>
                    <span className={styles.moduleStatus}>
                      <span className={styles.moduleStatusDot} />
                      {module.status}
                    </span>
                  </span>
                  <span className={styles.moduleArrow} aria-hidden="true">
                    ↗
                  </span>
                </Link>
              ))}
            </div>
          </AdminCard>
        </>
      )}
    </main>
  );
}
