"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { FeedbackCategory } from "@/lib/support";
import { resolveUserDisplayName } from "@/lib/user-profile";
import {
  isPremiumMembershipStatusResponse,
  type PremiumMembershipStatusResponse,
} from "@/lib/premium-status";
import { MEMBERSHIP_UPDATED_EVENT } from "@/components/PremiumStatusProvider";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import {
  clearCachedProfileSnapshot,
  clearPrivateHeaderRouteCaches,
  getCachedProfileSnapshot,
  setCachedProfileSnapshot,
} from "@/lib/header-route-cache";
import ProfileDashboardView, {
  ProfileDashboardSkeleton,
  type CatalogExam,
  type ProfileData,
  type SavedQuestion,
  type TestHistory,
} from "@/components/profile/ProfileDashboardView";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function requestApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: {
      ...(init?.body && !(init.body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : {}),
      ...init?.headers,
    },
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    if (response.status === 413) {
      throw new Error("The selected photo exceeds the server upload size limit.");
    }
    if (!response.ok) {
      throw new Error(`The request could not be completed (HTTP ${response.status}).`);
    }
    throw new Error("The server returned an unreadable response.");
  }
  if (!isRecord(payload))
    throw new Error("The server returned an invalid response.");
  if (!response.ok) {
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : "The request could not be completed.",
    );
  }
  return payload as T;
}

const maxAvatarSizeBytes = 2 * 1024 * 1024;
const allowedAvatarTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

function withAvatarCacheBust(url: string | null) {
  if (!url) return null;
  try {
    const parsedUrl = new URL(url);
    parsedUrl.searchParams.set("avatar_version", String(Date.now()));
    return parsedUrl.toString();
  } catch {
    return url;
  }
}

export default function StudentProfile() {
  const router = useRouter();
  const { user: navUser } = useNavigationProfile();
  const initialCache = getCachedProfileSnapshot(navUser?.id);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const authenticatedUserId = useRef<string | null>(
    initialCache?.userId ?? null,
  );
  const [profile, setProfile] = useState<ProfileData | null>(
    () => (initialCache?.profile as ProfileData | null) ?? null,
  );
  const [history, setHistory] = useState<TestHistory | null>(
    () => (initialCache?.testHistory as TestHistory | null) ?? null,
  );
  const [exams, setExams] = useState<CatalogExam[]>(
    () => initialCache?.exams ?? [],
  );
  const [selectedExamIds, setSelectedExamIds] = useState<number[]>(
    () => initialCache?.selectedExamIds ?? [],
  );
  const [savedQuestions, setSavedQuestions] = useState<SavedQuestion[]>(
    () => (initialCache?.savedQuestions as SavedQuestion[] | undefined) ?? [],
  );
  const [savedQuestionCount, setSavedQuestionCount] = useState<number | null>(
    () => initialCache?.savedQuestionCount ?? null,
  );
  const [membership, setMembership] =
    useState<PremiumMembershipStatusResponse | null>(
      () => initialCache?.membership ?? null,
    );
  const [displayName, setDisplayName] = useState(
    () => initialCache?.displayName ?? "Student",
  );
  const [fullName, setFullName] = useState(
    () => initialCache?.fullName ?? "",
  );
  const [selectedExamId, setSelectedExamId] = useState("");
  const [loading, setLoading] = useState(() => !initialCache);
  const [profileDataLoading, setProfileDataLoading] = useState(
    () => !(initialCache && initialCache.profile !== null),
  );
  const [examDataLoading, setExamDataLoading] = useState(
    () => !(initialCache && initialCache.exams.length > 0),
  );
  const [savedQuestionsLoading, setSavedQuestionsLoading] = useState(
    () => !(initialCache && initialCache.savedQuestionCount !== null),
  );
  const [membershipLoading, setMembershipLoading] = useState(
    () => !(initialCache && initialCache.membership !== null),
  );
  const [authStatus, setAuthStatus] = useState<
    "checking" | "authenticated" | "unauthenticated"
  >(() => (initialCache ? "authenticated" : "checking"));
  const [retryCount, setRetryCount] = useState(0);
  const [pageError, setPageError] = useState("");
  const [profileError, setProfileError] = useState("");
  const [examsError, setExamsError] = useState("");
  const [savedQuestionsError, setSavedQuestionsError] = useState("");
  const [membershipError, setMembershipError] = useState("");
  const [success, setSuccess] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [editingName, setEditingName] = useState(false);

  const examById = useMemo(
    () => new Map(exams.map((exam) => [exam.id, exam])),
    [exams],
  );
  const selectedExams = useMemo(
    () =>
      selectedExamIds.flatMap((id) => {
        const exam = examById.get(id);
        return exam ? [exam] : [];
      }),
    [examById, selectedExamIds],
  );

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    function clearPrivateData() {
      setProfile(null);
      setHistory(null);
      setExams([]);
      setSelectedExamIds([]);
      setSelectedExamId("");
      setSavedQuestions([]);
      setSavedQuestionCount(null);
      setMembership(null);
      setProfileDataLoading(true);
      setExamDataLoading(true);
      setSavedQuestionsLoading(true);
      setMembershipLoading(true);
      setDisplayName("Student");
      setFullName("");
      setPageError("");
      setProfileError("");
      setExamsError("");
      setSavedQuestionsError("");
      setMembershipError("");
      setSuccess("");
      setEditingName(false);
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session?.user) {
        authenticatedUserId.current = null;
        clearCachedProfileSnapshot();
        clearPrivateData();
        setAuthStatus("unauthenticated");
        setLoading(false);
        router.replace("/login");
        return;
      }

      const currentUserId = authenticatedUserId.current;
      if (currentUserId && currentUserId !== session.user.id) {
        authenticatedUserId.current = session.user.id;
        clearCachedProfileSnapshot();
        clearPrivateData();
        setAuthStatus("checking");
        setLoading(true);
        setRetryCount((count) => count + 1);
      }
    });

    async function loadProfilePage() {
      const activeCached = getCachedProfileSnapshot(
        authenticatedUserId.current,
      );
      if (!activeCached) {
        setLoading(true);
        clearPrivateData();
      }
      let verifiedUser = false;
      try {
        const { data, error } = await supabase.auth.getUser();
        if (!active) return;
        if (error || !data.user) {
          if (error && error.name !== "AuthSessionMissingError") {
            console.error("Unable to verify profile page user:", error);
          }
          authenticatedUserId.current = null;
          clearCachedProfileSnapshot();
          clearPrivateData();
          setAuthStatus("unauthenticated");
          router.replace("/login");
          return;
        }
        verifiedUser = true;
        authenticatedUserId.current = data.user.id;
        setAuthStatus("authenticated");
        const existingForUser = getCachedProfileSnapshot(data.user.id);
        if (!existingForUser) {
          setDisplayName(resolveUserDisplayName(data.user));
        } else {
          setLoading(false);
        }

        const persistSlice = (
          patch: Partial<
            Omit<NonNullable<ReturnType<typeof getCachedProfileSnapshot>>, "cachedAt">
          >,
        ) => {
          const prev = getCachedProfileSnapshot(data.user.id);
          setCachedProfileSnapshot({
            userId: data.user.id,
            profile: prev?.profile ?? null,
            testHistory: prev?.testHistory ?? null,
            exams: prev?.exams ?? [],
            selectedExamIds: prev?.selectedExamIds ?? [],
            savedQuestions: prev?.savedQuestions ?? [],
            savedQuestionCount: prev?.savedQuestionCount ?? null,
            membership: prev?.membership ?? null,
            fullName: prev?.fullName ?? resolveUserDisplayName(data.user),
            displayName: prev?.displayName ?? resolveUserDisplayName(data.user),
            ...patch,
          });
        };

        void (async () => {
          try {
            const result = await requestApi<{
              profile: ProfileData;
              testHistory: TestHistory;
            }>("/api/profile");
            if (!active) return;
            const resolvedFullName =
              result.profile.fullName ?? resolveUserDisplayName(data.user);
            const resolvedDisplay =
              result.profile.fullName?.trim() || resolveUserDisplayName(data.user);
            setProfile(result.profile);
            setHistory(result.testHistory);
            setFullName(resolvedFullName);
            setDisplayName(resolvedDisplay);
            setProfileError(result.profile.avatarError ?? "");
            persistSlice({
              profile: result.profile,
              testHistory: result.testHistory,
              fullName: resolvedFullName,
              displayName: resolvedDisplay,
            });
          } catch (error) {
            if (!active) return;
            console.error("Unable to load Student Profile:", error);
            if (!existingForUser?.profile) {
              setPageError(
                error instanceof Error
                  ? error.message
                  : "Unable to load your profile. Please try again.",
              );
            }
          } finally {
            if (active) setProfileDataLoading(false);
          }
        })();

        void (async () => {
          const examLoadMessages: string[] = [];
          try {
            const [examsResult, catalogResult] = await Promise.allSettled([
              requestApi<{ exams: Array<{ examId: number }> }>(
                "/api/profile/exams",
              ),
              supabase.rpc("get_exam_catalog"),
            ]);
            if (!active) return;

            if (examsResult.status === "fulfilled") {
              const ids = examsResult.value.exams.map((exam) => exam.examId);
              setSelectedExamIds(ids);
              persistSlice({ selectedExamIds: ids });
            } else {
              console.error(
                "Unable to load selected exams:",
                examsResult.reason,
              );
              examLoadMessages.push("Unable to load your exam selections.");
            }

            if (
              catalogResult.status === "fulfilled" &&
              !catalogResult.value.error
            ) {
              const response = catalogResult.value.data;
              if (isRecord(response) && Array.isArray(response.groups)) {
                const options: CatalogExam[] = [];
                for (const group of response.groups) {
                  if (!isRecord(group) || !Array.isArray(group.exams)) continue;
                  for (const exam of group.exams) {
                    if (
                      isRecord(exam) &&
                      typeof exam.id === "number" &&
                      typeof exam.name === "string" &&
                      typeof exam.slug === "string"
                    ) {
                      options.push({
                        id: exam.id,
                        name: exam.name,
                        slug: exam.slug,
                        groupName:
                          typeof group.name === "string" ? group.name : "Exam",
                      });
                    }
                  }
                }
                setExams(options);
                persistSlice({ exams: options });
              } else {
                examLoadMessages.push(
                  "The exam catalogue returned an invalid response.",
                );
              }
            } else {
              const error =
                catalogResult.status === "rejected"
                  ? catalogResult.reason
                  : catalogResult.value.error;
              console.error(
                "Unable to load the exam catalogue for profile:",
                error,
              );
              examLoadMessages.push("Unable to load the exam catalogue.");
            }
            setExamsError(examLoadMessages.join(" "));
          } catch (error) {
            if (!active) return;
            console.error("Unable to load profile exam data:", error);
            setExamsError("Unable to load your exam selections and catalogue.");
          } finally {
            if (active) setExamDataLoading(false);
          }
        })();

        void (async () => {
          try {
            const result = await requestApi<{
              questions: SavedQuestion[];
              totalCount: number | null;
            }>("/api/profile/saved-questions");
            if (!active) return;
            setSavedQuestions(result.questions);
            setSavedQuestionCount(result.totalCount);
            setSavedQuestionsError("");
            persistSlice({
              savedQuestions: result.questions,
              savedQuestionCount: result.totalCount,
            });
          } catch (error) {
            if (!active) return;
            console.error("Unable to load saved questions:", error);
            setSavedQuestionsError(
              error instanceof Error
                ? error.message
                : "Unable to load your saved question references.",
            );
          } finally {
            if (active) setSavedQuestionsLoading(false);
          }
        })();

        void (async () => {
          try {
            const result = await requestApi<unknown>("/api/profile/membership");
            if (!isPremiumMembershipStatusResponse(result)) {
              throw new Error(
                "Premium information returned an invalid response.",
              );
            }
            if (!active) return;
            setMembership(result);
            setMembershipError("");
            persistSlice({ membership: result });
          } catch (error) {
            if (!active) return;
            console.error("Unable to load profile membership:", error);
            setMembershipError(
              error instanceof Error
                ? error.message
                : "Premium information couldn't be loaded.",
            );
          } finally {
            if (active) setMembershipLoading(false);
          }
        })();

        setLoading(false);
      } catch (error) {
        console.error("Unable to load Student Profile:", error);
        if (active) {
          if (!verifiedUser) {
            authenticatedUserId.current = null;
            clearPrivateData();
            setAuthStatus("unauthenticated");
            router.replace("/login");
          } else {
            setPageError(
              error instanceof Error
                ? error.message
                : "Unable to load your profile. Please try again.",
            );
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadProfilePage();
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [retryCount, router]);

  useEffect(() => {
    let active = true;
    function handleMembershipUpdated() {
      if (!authenticatedUserId.current) return;
      void requestApi<unknown>("/api/profile/membership")
        .then((result) => {
          if (!active || !isPremiumMembershipStatusResponse(result)) return;
          setMembership(result);
          setMembershipError("");
        })
        .catch(() => {
          // Keep existing profile state; explicit reload/retry remains available.
        });
    }

    window.addEventListener(MEMBERSHIP_UPDATED_EVENT, handleMembershipUpdated);
    return () => {
      active = false;
      window.removeEventListener(
        MEMBERSHIP_UPDATED_EVENT,
        handleMembershipUpdated,
      );
    };
  }, []);

  function retryLoading() {
    setPageError("");
    setRetryCount((count) => count + 1);
    if (authenticatedUserId.current) {
      window.dispatchEvent(
        new CustomEvent("profile-updated", {
          detail: { userId: authenticatedUserId.current },
        }),
      );
    }
  }

  function toggleNameEdit() {
    if (editingName) {
      setFullName(profile?.fullName ?? displayName);
      setEditingName(false);
      return;
    }
    setFullName(profile?.fullName ?? displayName);
    setPageError("");
    setSuccess("");
    setEditingName(true);
  }

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPageError("");
    setSuccess("");
    const name = fullName.trim();
    if (!name || name.length > 100) {
      setPageError("Full name must be between 1 and 100 characters.");
      return;
    }
    setBusyAction("name");
    try {
      const result = await requestApi<{ fullName: string }>("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({ fullName: name }),
      });
      setFullName(result.fullName);
      setDisplayName(result.fullName);
      setProfile((current) => ({
        fullName: result.fullName,
        avatarUrl: current?.avatarUrl ?? null,
        avatarError: current?.avatarError ?? null,
        email: current?.email ?? null,
        memberSince: current?.memberSince ?? "",
      }));
      setEditingName(false);
      setSuccess("Your profile name was updated.");
      window.dispatchEvent(
        new CustomEvent("profile-updated", {
          detail: {
            userId: authenticatedUserId.current,
            fullName: result.fullName,
          },
        }),
      );
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : "Unable to save profile.",
      );
    } finally {
      setBusyAction("");
    }
  }

  function selectAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return null;
    if (!allowedAvatarTypes.has(file.type)) {
      setProfileError("Profile photos must be JPEG, PNG, or WebP.");
      return null;
    }
    if (file.size === 0 || file.size > maxAvatarSizeBytes) {
      setProfileError("Profile photos must be no larger than 2 MB.");
      return null;
    }
    setProfileError("");
    setPageError("");
    setSuccess("");
    return file;
  }

  async function uploadAvatar(file: File) {
    if (
      !allowedAvatarTypes.has(file.type) ||
      file.size === 0 ||
      file.size > maxAvatarSizeBytes
    ) {
      setProfileError(
        "The cropped photo must be JPEG, PNG, or WebP and no larger than 2 MB.",
      );
      return false;
    }
    setProfileError("");
    setPageError("");
    setSuccess("");
    setBusyAction("avatar");
    try {
      const formData = new FormData();
      formData.set("avatar", file);
      const result = await requestApi<{
        path: string;
        avatarUrl: string | null;
        warning?: string;
      }>("/api/profile/avatar", { method: "POST", body: formData });
      const avatarUrl = withAvatarCacheBust(result.avatarUrl);
      setProfile((current) => ({
        fullName: current?.fullName ?? null,
        avatarUrl,
        avatarError: result.warning ?? null,
        email: current?.email ?? null,
        memberSince: current?.memberSince ?? "",
      }));
      setProfileError(result.warning ?? "");
      if (!result.warning) setSuccess("Your profile photo was updated.");
      window.dispatchEvent(
        new CustomEvent("profile-avatar-updated", {
          detail: { userId: authenticatedUserId.current, avatarUrl },
        }),
      );
      return true;
    } catch (error) {
      setProfileError(
        error instanceof Error
          ? error.message
          : "Unable to upload profile photo.",
      );
      return false;
    } finally {
      setBusyAction("");
    }
  }

  async function addExam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const examId = Number(selectedExamId);
    if (!Number.isSafeInteger(examId) || !examById.has(examId)) return;
    setBusyAction("exam");
    setPageError("");
    setSuccess("");
    try {
      await requestApi("/api/profile/exams", {
        method: "POST",
        body: JSON.stringify({ examId }),
      });
      setSelectedExamIds((current) =>
        current.includes(examId) ? current : [...current, examId],
      );
      setSelectedExamId("");
      setSuccess("Exam added to your preparation list.");
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : "Unable to add this exam.",
      );
    } finally {
      setBusyAction("");
    }
  }

  async function removeExam(examId: number) {
    setBusyAction(`exam-${examId}`);
    setPageError("");
    setSuccess("");
    try {
      await requestApi("/api/profile/exams", {
        method: "DELETE",
        body: JSON.stringify({ examId }),
      });
      setSelectedExamIds((current) => current.filter((id) => id !== examId));
      setSuccess("Exam removed from your preparation list.");
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : "Unable to remove this exam.",
      );
    } finally {
      setBusyAction("");
    }
  }

  async function removeSavedQuestion(savedId: string) {
    setBusyAction(`saved-${savedId}`);
    setPageError("");
    setSuccess("");
    try {
      await requestApi("/api/profile/saved-questions", {
        method: "DELETE",
        body: JSON.stringify({ savedId }),
      });
      setSavedQuestions((current) =>
        current.filter((question) => question.savedId !== savedId),
      );
      setSavedQuestionCount((current) =>
        current === null ? null : Math.max(0, current - 1),
      );
      setSuccess("Saved question reference removed.");
    } catch (error) {
      setPageError(
        error instanceof Error
          ? error.message
          : "Unable to remove saved question.",
      );
    } finally {
      setBusyAction("");
    }
  }

  async function submitFeedback(feedback: {
    category: FeedbackCategory;
    message: string;
    rating: number | null;
  }) {
    setBusyAction("feedback");
    try {
      const result = await requestApi<{ reference: string }>("/api/feedback", {
        method: "POST",
        body: JSON.stringify(feedback),
      });
      return result.reference;
    } finally {
      setBusyAction("");
    }
  }

  async function createTipOrder(amount: number) {
    const result = await requestApi<{
      orderId: string;
      amount: number;
      currency: string;
      keyId: string;
    }>("/api/tips", {
      method: "POST",
      body: JSON.stringify({ amount }),
    });
    if (
      !result.orderId ||
      !Number.isSafeInteger(result.amount) ||
      result.amount !== amount * 100 ||
      result.currency !== "INR" ||
      !result.keyId.startsWith("rzp_test_")
    ) {
      throw new Error("The server returned an invalid tip payment order.");
    }
    return result;
  }

  async function verifyTipPayment(payment: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) {
    const result = await requestApi<{ verified?: boolean; status?: string }>(
      "/api/tips/verify",
      {
        method: "POST",
        body: JSON.stringify(payment),
      },
    );
    if (result.verified !== true || result.status !== "paid") {
      throw new Error("The server has not confirmed this tip payment.");
    }
  }

  async function signOut() {
    setPageError("");
    setBusyAction("signout");
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setProfile(null);
      setHistory(null);
      setExams([]);
      setSelectedExamIds([]);
      setSavedQuestions([]);
      setSavedQuestionCount(null);
      setDisplayName("Student");
      authenticatedUserId.current = null;
      clearPrivateHeaderRouteCaches();
      setAuthStatus("unauthenticated");
      router.replace("/");
      router.refresh();
    } catch (error) {
      console.error("Unable to sign out:", error);
      setPageError("Sign out failed. Please try again.");
      setBusyAction("");
    }
  }

  if (loading || authStatus !== "authenticated") {
    return <ProfileDashboardSkeleton />;
  }

  return (
    <ProfileDashboardView
      displayName={displayName}
      profile={profile}
      history={history}
      exams={exams}
      selectedExams={selectedExams}
      selectedExamCount={selectedExamIds.length}
      savedQuestions={savedQuestions}
      savedQuestionCount={savedQuestionCount}
      membership={membership}
      membershipLoading={membershipLoading}
      membershipError={membershipError}
      profileDataLoading={profileDataLoading}
      examDataLoading={examDataLoading}
      savedQuestionsLoading={savedQuestionsLoading}
      selectedExamId={selectedExamId}
      fullName={fullName}
      editingName={editingName}
      pageError={pageError}
      success={success}
      profileError={profileError}
      examsError={examsError}
      savedQuestionsError={savedQuestionsError}
      busyAction={busyAction}
      avatarInputRef={avatarInputRef}
      onRetry={retryLoading}
      onFullNameChange={setFullName}
      onSelectedExamChange={setSelectedExamId}
      onToggleNameEdit={toggleNameEdit}
      onSaveName={saveName}
      onAvatarUpload={selectAvatar}
      onCropAvatarSave={uploadAvatar}
      onAddExam={addExam}
      onRemoveExam={(examId) => void removeExam(examId)}
      onRemoveSavedQuestion={(savedId) => void removeSavedQuestion(savedId)}
      onCreateTipOrder={createTipOrder}
      onVerifyTipPayment={verifyTipPayment}
      onSubmitFeedback={submitFeedback}
      onSignOut={() => void signOut()}
    />
  );
}
