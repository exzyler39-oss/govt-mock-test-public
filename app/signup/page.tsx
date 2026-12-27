"use client";

import Link from "@/components/MotionLink";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import styles from "./SignupPage.module.css";

const PENDING_SIGNUP_EMAIL_KEY = "govt-mock-test-pending-signup-email";
const SIGNUP_RESEND_UNTIL_KEY = "govt-mock-test-signup-resend-until";
const RESEND_COOLDOWN_MS = 60_000;

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const nameInvalid = error === "Please enter your full name.";
  const emailInvalid = error === "Please enter your email address.";
  const passwordInvalid =
    error === "Please enter a password." ||
    error === "Password must be at least 6 characters long.";
  const confirmPasswordInvalid = error === "Passwords do not match.";

  async function handleSignup(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (loading) return;

    setError("");

    if (!name.trim()) {
      setError("Please enter your full name.");
      return;
    }

    if (!email.trim()) {
      setError("Please enter your email address.");
      return;
    }

    if (!password) {
      setError("Please enter a password.");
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

    setLoading(true);

    try {
      const supabase = createClient();
      const normalizedEmail = email.trim();

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            full_name: name.trim(),
          },
        },
      });

      if (error) {
        setError(error.message);
        return;
      }

      if (data.user?.identities?.length === 0) {
        setError(
          "An account with this email may already exist. Try logging in or resetting your password.",
        );
        return;
      }

      try {
        sessionStorage.setItem(PENDING_SIGNUP_EMAIL_KEY, normalizedEmail);
        sessionStorage.setItem(
          SIGNUP_RESEND_UNTIL_KEY,
          String(Date.now() + RESEND_COOLDOWN_MS),
        );
      } catch (storageError) {
        console.error("Unable to save pending signup details:", storageError);
        setError(
          "Your account was created, but this browser could not save the email needed to verify it. Please enable session storage and try again.",
        );
        return;
      }

      setPassword("");
      setConfirmPassword("");
      router.push("/verify-email");
    } catch (error) {
      console.error(error);
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className={styles.scene}>
      <div className={styles.sceneContent}>
        <section className={styles.card} aria-labelledby="signup-heading">
          <Link href="/" className={styles.brand} aria-label="Govt Mock Test home">
            <span className={styles.brandMark} aria-hidden="true">G</span>
            <span>Govt Mock Test</span>
          </Link>

          <div className={styles.heading}>
            <p className={styles.cardKicker}>GET STARTED</p>
            <h1 id="signup-heading">Create your account</h1>
            <p className={styles.subtitle}>
              Create an account to save your progress and track
              your mock test performance.
            </p>
          </div>

          {error && (
            <div
              id="signup-error"
              className={styles.error}
              role="alert"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSignup} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="name">Full Name</label>
              <input
                id="name"
                type="text"
                placeholder="Enter your full name"
                required
                aria-invalid={nameInvalid}
                aria-describedby={nameInvalid ? "signup-error" : undefined}
                value={name}
                onChange={(event) =>
                  setName(event.target.value)
                }
                autoComplete="name"
                disabled={loading}
                className={styles.input}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="email">Email Address</label>
              <input
                id="email"
                type="email"
                placeholder="Enter your email"
                required
                aria-invalid={emailInvalid}
                aria-describedby={emailInvalid ? "signup-error" : undefined}
                value={email}
                onChange={(event) =>
                  setEmail(event.target.value)
                }
                autoComplete="email"
                disabled={loading}
                className={styles.input}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                placeholder="Create a password"
                required
                aria-invalid={passwordInvalid}
                aria-describedby={passwordInvalid ? "signup-error" : undefined}
                value={password}
                onChange={(event) =>
                  setPassword(event.target.value)
                }
                autoComplete="new-password"
                disabled={loading}
                className={styles.input}
              />

              <p className={styles.helpText}>
                Use at least 6 characters.
              </p>
            </div>

            <div className={styles.field}>
              <label htmlFor="confirmPassword">Confirm Password</label>
              <input
                id="confirmPassword"
                type="password"
                placeholder="Re-enter your password"
                required
                aria-invalid={confirmPasswordInvalid}
                aria-describedby={
                  confirmPasswordInvalid ? "signup-error" : undefined
                }
                value={confirmPassword}
                onChange={(event) =>
                  setConfirmPassword(event.target.value)
                }
                autoComplete="new-password"
                disabled={loading}
                className={styles.input}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className={styles.submitButton}
            >
              <span>{loading ? "Creating Account..." : "Create Account"}</span>
              {!loading && (
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M4 10h12m-5-5 5 5-5 5" />
                </svg>
              )}
            </button>
          </form>

          <p className={styles.register}>
            Already have an account?{" "}
            <Link href="/login">
              Login
            </Link>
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
