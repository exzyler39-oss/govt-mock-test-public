"use client";

import Link from "@/components/MotionLink";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function ResetPasswordPage() {
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [recoveryChecked, setRecoveryChecked] = useState(false);
  const [recoveryDiagnostic, setRecoveryDiagnostic] = useState("");
  const recoveryReadyRef = useRef(false);

  useEffect(() => {
    const supabase = createClient();
    supabaseRef.current = supabase;
    let active = true;
    const urlParams = new URLSearchParams(window.location.search);
    const callbackDiagnostic = urlParams.get("recovery_debug") ?? "";
    const validDiagnostics = new Set([
      "callback_no_code",
      "callback_no_flow_id",
      "callback_verifier_unavailable",
      "callback_exchange_failed_verifier_present",
      "callback_exchange_failed_verifier_missing",
      "callback_no_flow_id_exchange_failed_verifier_present",
      "callback_no_flow_id_exchange_failed_verifier_missing",
      "callback_no_flow_id_verifier_unavailable",
      "callback_exchange_not_recovery",
      "callback_session_not_persisted",
      "reset_session_present_marker_rejected",
      "reset_server_session_present_browser_missing",
      "reset_session_missing",
      "reset_session_check_failed",
    ]);
    const safeCallbackDiagnostic = validDiagnostics.has(callbackDiagnostic)
      ? callbackDiagnostic
      : "";

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      console.info("[password recovery] auth event", {
        event,
        sessionPresent: Boolean(session),
      });
      if (event === "PASSWORD_RECOVERY" && session) {
        recoveryReadyRef.current = true;
        setRecoveryReady(true);
        setRecoveryChecked(true);
        setError("");
      }
    });

    void (async () => {
      try {
        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (!active) return;
        if (safeCallbackDiagnostic) {
          setRecoveryDiagnostic(safeCallbackDiagnostic);
        }

        const callbackError = urlParams.get("error");
        console.info("[password recovery] reset page session check", {
          sessionPresent: Boolean(session),
          sessionCheckFailed: Boolean(sessionError),
          callbackDiagnostic: safeCallbackDiagnostic || undefined,
        });
        if (callbackError === "invalid_recovery_link") {
          setError(
            "This password reset link is invalid or has expired. Request a new link and try again.",
          );
        }

        if (sessionError && callbackError !== "invalid_recovery_link") {
          setError("Unable to verify your password reset session.");
        } else if (!sessionError) {
          const recoveryResponse = await fetch("/api/auth/recovery-session", {
            cache: "no-store",
          });
          const recoveryResult = (await recoveryResponse.json()) as {
            recovery?: boolean;
            markerPresent?: boolean;
            sessionPresent?: boolean;
            error?: string;
          };
          if (!recoveryResponse.ok) {
            throw new Error(
              recoveryResult.error ??
                "Unable to verify your password reset session.",
            );
          }
          console.info("[password recovery] server recovery check", {
            browserSessionPresent: Boolean(session),
            serverSessionPresent: Boolean(recoveryResult.sessionPresent),
            recoveryMarkerPresent: Boolean(recoveryResult.markerPresent),
            recoveryAccepted: Boolean(recoveryResult.recovery),
          });
          if (session && recoveryResult.sessionPresent) {
            recoveryReadyRef.current = true;
            setRecoveryReady(true);
            setError("");
          } else if (!recoveryReadyRef.current) {
            const resetDiagnostic = session
              ? "reset_session_present_browser_missing"
              : recoveryResult.sessionPresent
                ? "reset_server_session_present_browser_missing"
                : "reset_session_missing";
            setRecoveryDiagnostic(
              [safeCallbackDiagnostic, resetDiagnostic]
                .filter(Boolean)
                .join(" → "),
            );
            console.warn("[password recovery] recovery session rejected", {
              diagnostic: resetDiagnostic,
              callbackDiagnostic: safeCallbackDiagnostic || undefined,
            });
            if (callbackError !== "invalid_recovery_link") {
              setError(
                "No active password reset session was found. Request a new password reset link and try again.",
              );
            }
          }
        }

        setRecoveryChecked(true);
      } catch (sessionCheckError) {
        if (!active) return;

        const callbackError = new URLSearchParams(window.location.search).get(
          "error",
        );
        if (
          !recoveryReadyRef.current &&
          callbackError !== "invalid_recovery_link"
        ) {
          setRecoveryDiagnostic(
            [safeCallbackDiagnostic, "reset_session_check_failed"]
              .filter(Boolean)
              .join(" → "),
          );
          setError(
            sessionCheckError instanceof Error
              ? sessionCheckError.message
              : "Unable to verify your password reset session.",
          );
        }
        setRecoveryChecked(true);
      }
    })();

    return () => {
      active = false;
      subscription.unsubscribe();
      supabaseRef.current = null;
    };
  }, []);

  const passwordInvalid =
    error === "Please enter a new password." ||
    error === "Password must be at least 6 characters long.";
  const confirmPasswordInvalid =
    error === "Please confirm your new password." ||
    error === "Passwords do not match.";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (loading) return;

    setError("");

    if (!password) {
      setError("Please enter a new password.");
      return;
    }

    if (!confirmPassword) {
      setError("Please confirm your new password.");
      return;
    }

    if (password.length < 6) {
      setError("Password must be at least 6 characters long.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    const supabase = supabaseRef.current;
    if (!recoveryReady || !supabase) {
      setError("Open a valid password reset link before continuing.");
      return;
    }

    setLoading(true);

    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password,
      });

      if (updateError) {
        setError(updateError.message);
        return;
      }

      try {
        const recoveryClearResponse = await fetch(
          "/api/auth/recovery-session",
          { method: "DELETE" },
        );
        if (!recoveryClearResponse.ok) {
          console.error("Unable to clear the completed recovery marker.");
        }
      } catch (clearError) {
        console.error(
          "Unable to clear the completed recovery marker:",
          clearError,
        );
      }
      setPassword("");
      setConfirmPassword("");
      setSuccess(true);
    } catch (updateError) {
      console.error("Failed to update password:", updateError);
      setError("Unable to update your password. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-slate-50 px-6 py-10 transition-colors dark:bg-slate-950">
      <div className="w-full max-w-md">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-xl transition-colors dark:border-slate-800 dark:bg-slate-900 sm:p-10">
          <div className="text-center">
            <Link href="/" className="inline-flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-lg font-bold text-white shadow-md">
                G
              </div>
              <span className="text-2xl font-bold text-slate-900 dark:text-white">
                Govt Mock Test
              </span>
            </Link>
          </div>

          <div className="mt-10">
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">
              Reset Password
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
              Enter and confirm your new password.
            </p>
            {!recoveryReady && !recoveryChecked && (
              <p
                role="status"
                className="mt-3 text-sm text-slate-500 dark:text-slate-400"
              >
                Verifying reset link...
              </p>
            )}
          </div>

          {error && (
            <div
              id="reset-password-error"
              role="alert"
              className="mt-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {recoveryDiagnostic && (
            <p
              role="status"
              className="mt-3 text-xs text-slate-500 dark:text-slate-400"
            >
              Recovery diagnostic: {recoveryDiagnostic}
            </p>
          )}

          {!recoveryReady &&
            recoveryChecked &&
            error.includes("reset link") && (
              <Link
                href="/forgot-password"
                className="mt-4 inline-block text-sm font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Request a new password reset link
              </Link>
            )}

          {success ? (
            <div className="mt-6">
              <div
                id="reset-password-success"
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                Your password has been updated successfully.
              </div>
              <Link
                href="/login"
                className="mt-6 block w-full rounded-xl bg-blue-600 py-3.5 text-center font-semibold text-white shadow-md transition hover:bg-blue-700 hover:shadow-lg"
              >
                Go to Login
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-8 space-y-5">
              <div>
                <label
                  htmlFor="password"
                  className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  New Password
                </label>
                <input
                  id="password"
                  type="password"
                  placeholder="Enter a new password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  required
                  disabled={loading || !recoveryReady}
                  aria-invalid={passwordInvalid}
                  aria-describedby={
                    passwordInvalid ? "reset-password-error" : undefined
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:ring-blue-950/50 dark:disabled:bg-slate-800"
                />
              </div>

              <div>
                <label
                  htmlFor="confirmPassword"
                  className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Confirm New Password
                </label>
                <input
                  id="confirmPassword"
                  type="password"
                  placeholder="Confirm your new password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  required
                  disabled={loading || !recoveryReady}
                  aria-invalid={confirmPasswordInvalid}
                  aria-describedby={
                    confirmPasswordInvalid ? "reset-password-error" : undefined
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:ring-blue-950/50 dark:disabled:bg-slate-800"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !recoveryReady}
                className="w-full rounded-xl bg-blue-600 py-3.5 font-semibold text-white shadow-md transition hover:bg-blue-700 hover:shadow-lg disabled:cursor-not-allowed disabled:bg-blue-400"
              >
                {loading
                  ? "Updating Password..."
                  : recoveryReady
                    ? "Update Password"
                    : recoveryChecked
                      ? "Reset Link Required"
                      : "Verifying Reset Link..."}
              </button>
            </form>
          )}

          {!success && (
            <div className="mt-8 text-center">
              <Link
                href="/login"
                className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Back to Login
              </Link>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
