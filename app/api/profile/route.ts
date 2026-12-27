import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { isTestPublished } from "@/lib/exams";
import { canUserAccessTest } from "@/lib/test-access";
import { supabaseAdmin } from "@/lib/supabase/admin";

type ProfileTest = {
  id: number;
  title: string;
  slug: string;
};

const profileActivityDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function getActivityDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = profileActivityDateFormatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  return year && month && day ? `${year}-${month}-${day}` : null;
}

function getFiniteMetric(value: number | null) {
  if (value === null) return null;
  const metric = Number(value);
  return Number.isFinite(metric) ? metric : null;
}

function getValidAccuracy(value: number | null) {
  const accuracy = getFiniteMetric(value);
  return accuracy !== null && accuracy >= 0 && accuracy <= 100
    ? accuracy
    : null;
}

function getAverage(values: number[]) {
  if (!values.length) return null;
  let scale = 0;
  for (const value of values) scale = Math.max(scale, Math.abs(value));
  if (scale === 0) return 0;
  return (
    values.reduce((sum, value) => sum + value / scale, 0) /
    values.length *
    scale
  );
}

function getAttemptActivityTimestamp(attempt: {
  status: string;
  started_at: string | null;
  submitted_at: string | null;
}) {
  return attempt.status === "completed"
    ? attempt.submitted_at ?? attempt.started_at
    : attempt.started_at ?? attempt.submitted_at;
}

export async function GET() {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: authentication.status === 401 ? "Authentication required." : "Unable to authenticate request." },
      { status: authentication.status ?? 500, headers: profileResponseHeaders },
    );
  }

  const { user } = authentication;

  try {
    const profilePromise = supabaseAdmin
      .from("profiles")
      .select("full_name, avatar_url")
      .eq("id", user.id)
      .maybeSingle();

    const attemptsPromise = (async () => {
      const attempts: Array<{
        id: string | number;
        test_id: number;
        score: number | null;
        accuracy: number | null;
        correct_count: number | null;
        wrong_count: number | null;
        unanswered_count: number | null;
        submitted_at: string | null;
        started_at: string | null;
        submission_key: string | null;
        status: string;
      }> = [];
      for (let from = 0; ; from += 500) {
        const { data: attemptPage, error: attemptsError } = await supabaseAdmin
          .from("test_attempts")
          .select("id, test_id, score, accuracy, correct_count, wrong_count, unanswered_count, submitted_at, started_at, submission_key, status")
          .eq("user_id", user.id)
          .order("submitted_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, from + 499);

        if (attemptsError) return { attempts: null, error: attemptsError };
        attempts.push(...(attemptPage ?? []));
        if (!attemptPage || attemptPage.length < 500) break;
      }
      return { attempts, error: null };
    })();

    const [{ data: profile, error: profileError }, attemptsResult] =
      await Promise.all([profilePromise, attemptsPromise]);
    if (profileError) {
      console.error("Failed to load authenticated profile:", profileError);
      return NextResponse.json(
        { error: "Unable to load profile information. Please try again." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    if (attemptsResult.error) {
      console.error("Profile test_attempts query failed:", {
        code: attemptsResult.error.code,
        message: attemptsResult.error.message,
        details: attemptsResult.error.details,
        hint: attemptsResult.error.hint,
      });
      return NextResponse.json(
        { error: "Unable to load test history." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    const attempts = attemptsResult.attempts;

    attempts.sort((left, right) => {
      const leftDate = Date.parse(getAttemptActivityTimestamp(left) ?? "");
      const rightDate = Date.parse(getAttemptActivityTimestamp(right) ?? "");
      return (
        (Number.isFinite(rightDate) ? rightDate : 0) -
          (Number.isFinite(leftDate) ? leftDate : 0) ||
        String(right.id).localeCompare(String(left.id))
      );
    });
    const completedAttempts = attempts
      .filter((attempt) => attempt.status === "completed")
      .sort((left, right) => {
        const leftDate = Date.parse(left.submitted_at ?? "");
        const rightDate = Date.parse(right.submitted_at ?? "");
        return (
          (Number.isFinite(rightDate) ? rightDate : 0) -
            (Number.isFinite(leftDate) ? leftDate : 0) ||
          String(right.id).localeCompare(String(left.id))
        );
      });
    const recentAttemptRows = attempts.slice(0, 10);
    const recentScoredTestIds = completedAttempts
      .filter((attempt) => getFiniteMetric(attempt.score) !== null)
      .slice(0, 10)
      .map((attempt) => attempt.test_id);
    const recentAccurateTestIds = completedAttempts
      .filter((attempt) => getValidAccuracy(attempt.accuracy) !== null)
      .slice(0, 10)
      .map((attempt) => attempt.test_id);
    const recentTestIds = [
      ...new Set([
        ...recentAttemptRows.map((attempt) => attempt.test_id),
        ...completedAttempts.slice(0, 10).map((attempt) => attempt.test_id),
        ...recentScoredTestIds,
        ...recentAccurateTestIds,
      ]),
    ];
    const avatarPromise = (async () => {
      let avatarUrl: string | null = null;
      let avatarError: string | null = null;
      const avatarPath = profile?.avatar_url;
      if (avatarPath && avatarPath.startsWith(`${user.id}/`)) {
        const { data, error } = await supabaseAdmin.storage
          .from("avatars")
          .createSignedUrl(avatarPath, 60 * 60);
        if (error) {
          console.error("Failed to sign private profile avatar:", error);
          avatarError = "Your profile photo could not be loaded.";
        } else {
          avatarUrl = data.signedUrl;
        }
      }
      return { avatarUrl, avatarError };
    })();
    const testsPromise = recentTestIds.length > 0
      ? supabaseAdmin
          .from("tests")
          .select("id, title, slug, is_published")
          .in("id", recentTestIds)
      : Promise.resolve({ data: [], error: null });
    const [testsResult, avatarResult] = await Promise.all([
      testsPromise,
      avatarPromise,
    ]);
    let testById = new Map<number, ProfileTest>();

    if (testsResult.error) {
      console.error("Profile tests metadata query failed: " + JSON.stringify({
        code: testsResult.error.code,
        message: testsResult.error.message,
        details: testsResult.error.details,
        hint: testsResult.error.hint,
      }));
      return NextResponse.json(
        { error: "Unable to load test history." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    testById = new Map(
      (testsResult.data ?? [])
        .filter(isTestPublished)
        .map((test) => [
          Number(test.id),
          { id: Number(test.id), title: String(test.title), slug: String(test.slug) },
        ]),
    );

    const scoredAttempts = completedAttempts.map((attempt) => ({
      testTitle:
        testById.get(Number(attempt.test_id))?.title ??
        "Test details unavailable",
      testSlug: testById.get(Number(attempt.test_id))?.slug ?? null,
      score: getFiniteMetric(attempt.score),
      accuracy: getValidAccuracy(attempt.accuracy),
      correct: Number(attempt.correct_count ?? 0),
      wrong: Number(attempt.wrong_count ?? 0),
      unanswered: Number(attempt.unanswered_count ?? 0),
      completedAt: attempt.submitted_at,
      submissionKey: attempt.submission_key,
    }));

    const { avatarUrl, avatarError } = avatarResult;

    const scores = scoredAttempts.flatMap((attempt) =>
      attempt.score === null ? [] : [attempt.score],
    );
    const accuracies = scoredAttempts.flatMap((attempt) =>
      attempt.accuracy === null ? [] : [attempt.accuracy],
    );
    const history = scoredAttempts.slice(0, 10);
    const scoreTrend = scoredAttempts
      .flatMap((attempt) =>
        attempt.score === null
          ? []
          : [{
              testTitle: attempt.testTitle,
              value: attempt.score,
              completedAt: attempt.completedAt,
            }],
      )
      .slice(0, 10);
    const accuracyTrend = scoredAttempts
      .flatMap((attempt) =>
        attempt.accuracy === null
          ? []
          : [{
              testTitle: attempt.testTitle,
              value: attempt.accuracy,
              completedAt: attempt.completedAt,
            }],
      )
      .slice(0, 10);
    const recentCompletedTestIds = [
      ...new Set(
        recentAttemptRows
          .filter((attempt) => attempt.status === "completed")
          .map((attempt) => Number(attempt.test_id))
          .filter((testId) => testById.has(testId)),
      ),
    ];
    const resultAccess = await Promise.all(
      recentCompletedTestIds.map(async (testId) => ({
        testId,
        access: await canUserAccessTest(user.id, testId),
      })),
    );
    const resultAccessByTestId = new Set(
      resultAccess.flatMap(({ testId, access }) =>
        "allowed" in access && access.allowed ? [testId] : [],
      ),
    );
    const recentActivity = recentAttemptRows.map((attempt) => ({
      id: String(attempt.id),
      testId: Number(attempt.test_id),
      testTitle:
        testById.get(Number(attempt.test_id))?.title ??
        "Test details unavailable",
      testSlug: testById.get(Number(attempt.test_id))?.slug ?? null,
      score: attempt.status === "completed" ? getFiniteMetric(attempt.score) : null,
      accuracy:
        attempt.status === "completed"
          ? getValidAccuracy(attempt.accuracy)
          : null,
      activityAt:
        attempt.status === "completed"
          ? attempt.submitted_at ?? attempt.started_at
          : attempt.started_at ?? attempt.submitted_at,
      startedAt: attempt.started_at,
      submittedAt: attempt.submitted_at,
      status: attempt.status,
      submissionKey: attempt.submission_key,
      canViewResult:
        attempt.status === "completed" &&
        resultAccessByTestId.has(Number(attempt.test_id)),
    }));
    let highestPriorScore: number | null = null;
    let setNewPersonalBest = false;
    for (const attempt of scoredAttempts.slice().reverse()) {
      if (attempt.score === null) continue;
      if (highestPriorScore !== null && attempt.score > highestPriorScore) {
        setNewPersonalBest = true;
      }
      highestPriorScore =
        highestPriorScore === null
          ? attempt.score
          : Math.max(highestPriorScore, attempt.score);
    }
    const today = getActivityDate(new Date().toISOString());
    if (!today) throw new Error("Unable to determine the profile activity date.");
    const activityByDate = new Map<string, number>();
    for (const attempt of attempts) {
      if (attempt.status === "abandoned") continue;
      const activityTimestamp = getAttemptActivityTimestamp(attempt);
      if (!activityTimestamp) continue;
      const date = getActivityDate(activityTimestamp);
      if (!date) continue;
      if (date > today) continue;
      activityByDate.set(date, (activityByDate.get(date) ?? 0) + 1);
    }

    const shiftDate = (date: string, days: number) => {
      const shifted = new Date(`${date}T00:00:00.000Z`);
      shifted.setUTCDate(shifted.getUTCDate() + days);
      return shifted.toISOString().slice(0, 10);
    };
    let currentStreak = 0;
    let streakDate = activityByDate.has(today) ? today : shiftDate(today, -1);
    while (activityByDate.has(streakDate)) {
      currentStreak += 1;
      streakDate = shiftDate(streakDate, -1);
    }

    let longestStreak = 0;
    let consecutiveDays = 0;
    let previousDate: string | null = null;
    for (const date of [...activityByDate.keys()].sort()) {
      consecutiveDays =
        previousDate && shiftDate(previousDate, 1) === date
          ? consecutiveDays + 1
          : 1;
      longestStreak = Math.max(longestStreak, consecutiveDays);
      previousDate = date;
    }
    const studyActivity = Array.from({ length: 14 }, (_, index) => {
      const date = shiftDate(today, index - 13);
      return { date, attempts: activityByDate.get(date) ?? 0 };
    });

    return NextResponse.json(
      {
        profile: {
          fullName: profile?.full_name ?? null,
          avatarUrl,
          avatarError,
          email: user.email ?? null,
          memberSince: user.created_at,
        },
        testHistory: {
          attemptedTests: attempts.length,
          completedTests: scoredAttempts.length,
          scoreCount: scores.length,
          accuracyCount: accuracies.length,
          bestScore: scores.length
            ? scores.reduce(
                (best, score, index) =>
                  index === 0 ? score : Math.max(best, score),
                0,
              )
            : null,
          bestAccuracy: accuracies.length
            ? accuracies.reduce(
                (best, accuracy) => Math.max(best, accuracy),
                0,
              )
            : null,
          setNewPersonalBest,
          averageScore: getAverage(scores),
          averageAccuracy: getAverage(accuracies),
          totalCorrect: scoredAttempts.reduce((sum, attempt) => sum + attempt.correct, 0),
          totalWrong: scoredAttempts.reduce((sum, attempt) => sum + attempt.wrong, 0),
          studyStreak: {
            current: currentStreak,
            longest: longestStreak,
            recentActivity: studyActivity,
          },
          recent: history,
          scoreTrend,
          accuracyTrend,
          recentActivity,
        },
      },
      { headers: profileResponseHeaders },
    );
  } catch (error) {
    console.error("Unexpected error loading profile:", error);
    return NextResponse.json(
      { error: "Unable to load profile information." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
}

export async function PATCH(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "A valid profile name is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    typeof (body as { fullName?: unknown }).fullName !== "string"
  ) {
    return NextResponse.json(
      { error: "Only a full name can be updated here." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const fullName = (body as { fullName: string }).fullName.trim();
  if (!fullName || fullName.length > 100) {
    return NextResponse.json(
      { error: "Full name must be between 1 and 100 characters." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const { data, error } = await supabaseAdmin
    .from("profiles")
    .upsert(
      {
        id: authentication.user.id,
        full_name: fullName,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    )
    .select("full_name")
    .single();

  if (error || !data) {
    console.error("Failed to update authenticated profile name:", error);
    return NextResponse.json(
      { error: "Unable to save your profile name." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json({ fullName: data.full_name }, { headers: profileResponseHeaders });
}
