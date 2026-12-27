"use client";

import Link from "@/components/MotionLink";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import styles from "@/app/signup/SignupPage.module.css";

const PENDING_SIGNUP_EMAIL_KEY = "govt-mock-test-pending-signup-email";
const SIGNUP_RESEND_UNTIL_KEY = "govt-mock-test-signup-resend-until";
const OTP_LENGTH = 8;
const RESEND_COOLDOWN_SECONDS = 60;
const RESEND_COOLDOWN_MS = RESEND_COOLDOWN_SECONDS * 1000;
const STORAGE_ERROR = "pending-signup-storage-error";

function subscribeToPendingSignup(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function getPendingSignupSnapshot() {
  try {
    return JSON.stringify([
      sessionStorage.getItem(PENDING_SIGNUP_EMAIL_KEY),
      sessionStorage.getItem(SIGNUP_RESEND_UNTIL_KEY),
    ]);
  } catch {
    return STORAGE_ERROR;
  }
}

function isAlreadyVerifiedError(message: string) {
  return /already\s+(confirmed|verified)/i.test(message);
}

function isRateLimitError(message: string, code?: string) {
  return (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    /rate.?limit|too many requests/i.test(message)
  );
}

function isCompleteOtp(token: string) {
  return token.length === OTP_LENGTH && /^\d+$/.test(token);
}

function getVerificationErrorMessage(message: string, code?: string) {
  if (code === "otp_expired" || /expired/i.test(message)) {
    return "This code has expired. Request a new code and try again.";
  }

  if (
    code === "invalid_credentials" ||
    /invalid|incorrect|token|otp|code/i.test(message)
  ) {
    return "That code is incorrect or no longer valid. Check it or request a new one.";
  }

  return "We couldn't verify your email right now. Check your connection and try again.";
}

export default function VerifyEmailPage() {
  const router = useRouter();
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const redirectTimer = useRef<number | null>(null);
  const pendingSignup = useSyncExternalStore(
    subscribeToPendingSignup,
    getPendingSignupSnapshot,
    () => null,
  );
  const pendingDetails =
    pendingSignup && pendingSignup !== STORAGE_ERROR
      ? (JSON.parse(pendingSignup) as [string | null, string | null])
      : [null, null];
  const email = pendingDetails[0]?.trim() ?? "";
  const ready = pendingSignup !== null;
  const storageError =
    pendingSignup === STORAGE_ERROR
      ? "This browser could not access the pending signup details. Return to signup to continue."
      : "";
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [cooldown, setCooldown] = useState(0);
  const [cooldownReady, setCooldownReady] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [verified, setVerified] = useState(false);
  const [alreadyVerified, setAlreadyVerified] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const details =
        pendingSignup && pendingSignup !== STORAGE_ERROR
          ? (JSON.parse(pendingSignup) as [string | null, string | null])
          : [null, null];
      const resendUntil = details[1] ? Number(details[1]) : 0;

      setCooldown(
        Number.isFinite(resendUntil)
          ? Math.max(0, Math.ceil((resendUntil - Date.now()) / 1000))
          : 0,
      );
      setCooldownReady(true);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [pendingSignup]);

  useEffect(() => {
    if (cooldown <= 0) return;

    const timer = window.setTimeout(() => {
      setCooldown((current) => Math.max(0, current - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(
    () => () => {
      if (redirectTimer.current) window.clearTimeout(redirectTimer.current);
    },
    [],
  );

  function clearPendingSignup() {
    try {
      sessionStorage.removeItem(PENDING_SIGNUP_EMAIL_KEY);
      sessionStorage.removeItem(SIGNUP_RESEND_UNTIL_KEY);
    } catch (clearError) {
      console.error("Unable to clear pending signup details:", clearError);
    }
  }

  function showAlreadyVerifiedNotice(message: string) {
    clearPendingSignup();
    setAlreadyVerified(true);
    setNotice(message);
    redirectTimer.current = window.setTimeout(() => {
      router.replace("/login");
    }, 1400);
  }

  function startResendCooldown() {
    const cooldownUntil = Date.now() + RESEND_COOLDOWN_MS;
    setCooldown(RESEND_COOLDOWN_SECONDS);

    try {
      sessionStorage.setItem(SIGNUP_RESEND_UNTIL_KEY, String(cooldownUntil));
    } catch (saveError) {
      console.error("Unable to save OTP resend cooldown:", saveError);
    }
  }

  function updateDigit(index: number, value: string) {
    const enteredDigits = value.replace(/\D/g, "");

    if (!enteredDigits) {
      setDigits((current) =>
        current.map((digit, digitIndex) => (digitIndex === index ? "" : digit)),
      );
      return;
    }

    if (enteredDigits.length > 1) {
      if (enteredDigits.length > OTP_LENGTH) {
        setError(`Enter exactly ${OTP_LENGTH} digits.`);
        return;
      }

      const nextDigits = Array(OTP_LENGTH).fill("");
      enteredDigits.split("").forEach((digit, digitIndex) => {
        nextDigits[digitIndex] = digit;
      });
      setDigits(nextDigits);
      inputRefs.current[Math.min(enteredDigits.length, OTP_LENGTH) - 1]?.focus();
      return;
    }

    setDigits((current) =>
      current.map((digit, digitIndex) =>
        digitIndex === index ? enteredDigits : digit,
      ),
    );
    if (index < OTP_LENGTH - 1) inputRefs.current[index + 1]?.focus();
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const pastedDigits = event.clipboardData
      .getData("text")
      .replace(/\D/g, "");

    if (!pastedDigits) return;

    event.preventDefault();
    if (pastedDigits.length > OTP_LENGTH) {
      setError(`Enter exactly ${OTP_LENGTH} digits.`);
      return;
    }

    const nextDigits = Array(OTP_LENGTH).fill("");
    pastedDigits.split("").forEach((digit, index) => {
      nextDigits[index] = digit;
    });
    setDigits(nextDigits);
    inputRefs.current[Math.min(pastedDigits.length, OTP_LENGTH) - 1]?.focus();
  }

  function handleKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
    index: number,
  ) {
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    } else if (event.key === "Backspace" && !digits[index] && index > 0) {
      event.preventDefault();
      setDigits((current) =>
        current.map((digit, digitIndex) =>
          digitIndex === index - 1 ? "" : digit,
        ),
      );
      inputRefs.current[index - 1]?.focus();
    }
  }

  async function handleVerify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verifying || verified || alreadyVerified) return;

    setError("");
    setSuccess("");
    setNotice("");

    const token = digits.join("");
    if (!isCompleteOtp(token)) {
      setError(`Enter the complete ${OTP_LENGTH}-digit verification code.`);
      return;
    }

    setVerifying(true);

    try {
      const supabase = createClient();
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        email,
        token,
        type: "email",
      });

      if (verifyError) {
        if (isAlreadyVerifiedError(verifyError.message)) {
          showAlreadyVerifiedNotice(
            "This email is already verified. Taking you to login...",
          );
        } else {
          setError(
            getVerificationErrorMessage(
              verifyError.message,
              verifyError.code,
            ),
          );
        }
        return;
      }

      clearPendingSignup();
      setVerified(true);

      if (!data.session) {
        showAlreadyVerifiedNotice(
          "Your email is verified. Taking you to login...",
        );
        return;
      }

      setSuccess("Email verified successfully. Redirecting...");
      redirectTimer.current = window.setTimeout(() => {
        router.replace("/");
        router.refresh();
      }, 900);
    } catch (verifyError) {
      console.error("Email OTP verification failed:", verifyError);
      setError(
        "We couldn't reach the verification service. Check your connection and try again.",
      );
    } finally {
      setVerifying(false);
    }
  }

  async function handleResend() {
    if (resending || verifying || cooldown > 0 || !email || alreadyVerified) {
      return;
    }

    setError("");
    setSuccess("");
    setNotice("");
    setResending(true);
    startResendCooldown();

    try {
      const supabase = createClient();
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email,
      });

      if (resendError) {
        if (isAlreadyVerifiedError(resendError.message)) {
          showAlreadyVerifiedNotice(
            "This email is already verified. Taking you to login...",
          );
        } else if (isRateLimitError(resendError.message, resendError.code)) {
          setError(
            "Too many code requests. Please wait a moment before trying again.",
          );
        } else {
          setError(
            "We couldn't resend the code. Check your connection and try again.",
          );
        }
        return;
      }

      setDigits(Array(OTP_LENGTH).fill(""));
      setSuccess("A new verification code has been sent to your email.");
    } catch (resendError) {
      console.error("Email OTP resend failed:", resendError);
      setError(
        "We couldn't reach the email service. Please wait before trying again.",
      );
    } finally {
      setResending(false);
    }
  }

  return (
    <main className={styles.scene}>
      <div className={styles.sceneContent}>
        <section className={styles.card} aria-labelledby="verify-email-heading">
          <Link href="/" className={styles.brand} aria-label="Govt Mock Test home">
            <span className={styles.brandMark} aria-hidden="true">
              G
            </span>
            <span>Govt Mock Test</span>
          </Link>

          <div className={styles.heading}>
            <p className={styles.cardKicker}>EMAIL VERIFICATION</p>
            <h1 id="verify-email-heading">
              {ready && !email ? "Verification details unavailable" : "Verify your email"}
            </h1>
            <p className={styles.subtitle}>
              {ready && !email
                ? storageError ||
                  "There is no pending signup for this browser session. Return to signup to request a new code."
                : `Enter the ${OTP_LENGTH}-digit code we sent to the email address below.`}
            </p>
          </div>

          {!ready ? (
            <p className={styles.otpLoading} role="status">
              Loading verification details...
            </p>
          ) : !email ? (
            <Link
              href="/signup"
              className={`${styles.submitButton} ${styles.otpVerifyButton} ${styles.otpButtonLink}`}
            >
              Return to Signup
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4 10h12m-5-5 5 5-5 5" />
              </svg>
            </Link>
          ) : (
            <>
              <div className={styles.emailNotice}>
                <span>Verification code sent to</span>
                <strong>{email}</strong>
              </div>

              {error && (
                <div id="otp-error" className={styles.error} role="alert">
                  {error}
                </div>
              )}

              {success && (
                <div id="otp-success" className={styles.otpSuccess} role="status">
                  {success}
                </div>
              )}

              {notice && (
                <div className={styles.otpSuccess} role="status">
                  {notice}{" "}
                  <Link href="/login" className={styles.otpInlineLink}>
                    Go to Login
                  </Link>
                </div>
              )}

              {!alreadyVerified && (
                <>
                  <form onSubmit={handleVerify} className={styles.otpForm}>
                    <div
                      className={styles.otpInputs}
                      role="group"
                      aria-label={`${OTP_LENGTH}-digit verification code`}
                    >
                      {digits.map((digit, index) => (
                        <input
                          key={index}
                          ref={(element) => {
                            inputRefs.current[index] = element;
                          }}
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={OTP_LENGTH}
                          autoComplete={index === 0 ? "one-time-code" : "off"}
                          aria-label={`Digit ${index + 1} of ${OTP_LENGTH}`}
                          aria-invalid={Boolean(error)}
                          aria-describedby={error ? "otp-error" : undefined}
                          value={digit}
                          onChange={(event) =>
                            updateDigit(index, event.target.value)
                          }
                          onPaste={handlePaste}
                          onKeyDown={(event) => handleKeyDown(event, index)}
                          disabled={
                            verifying ||
                            resending ||
                            verified
                          }
                          onFocus={(event) => event.currentTarget.select()}
                          className={styles.otpInput}
                        />
                      ))}
                    </div>

                    <button
                      type="submit"
                      disabled={
                        verifying ||
                        resending ||
                        verified ||
                        !isCompleteOtp(digits.join(""))
                      }
                      className={`${styles.submitButton} ${styles.otpVerifyButton}`}
                    >
                      <span>
                        {verifying ? "Verifying..." : "Verify Email"}
                      </span>
                      {!verifying && (
                        <svg viewBox="0 0 20 20" aria-hidden="true">
                          <path d="M4 10h12m-5-5 5 5-5 5" />
                        </svg>
                      )}
                    </button>
                  </form>

                  <div className={styles.otpResend}>
                    <span>Didn&apos;t receive a code?</span>
                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={
                        resending ||
                        verifying ||
                        !cooldownReady ||
                        cooldown > 0 ||
                        alreadyVerified ||
                        verified
                      }
                      className={styles.otpResendButton}
                    >
                      {resending ? "Sending..." : "Resend OTP"}
                    </button>
                    {cooldown > 0 && (
                      <span className={styles.otpCooldown} aria-live="polite">
                        Try again in {cooldown}s
                      </span>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          <p className={styles.register}>
            Need to use a different email? <Link href="/signup">Return to signup</Link>
          </p>
        </section>

        <Link href="/" className={styles.backLink}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M12.5 4.5 7 10l5.5 5.5" />
          </svg>
          Back to home
        </Link>
      </div>
    </main>
  );
}
