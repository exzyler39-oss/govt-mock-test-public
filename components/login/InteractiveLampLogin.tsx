"use client";

import Link from "@/components/MotionLink";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import styles from "./InteractiveLampLogin.module.css";

const INVALID_CREDENTIALS_MESSAGE =
  "Unable to log in. Please check your email and password. If you haven't created an account yet, please sign up first.";

export default function InteractiveLampLogin() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function handleLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (loading) return;

    setError("");
    setSuccess("");

    if (!email || !password) {
      setError("Please enter your email and password.");
      return;
    }

    setLoading(true);

    try {
      const supabase = createClient();

      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setError(
          error.code === "invalid_credentials"
            ? INVALID_CREDENTIALS_MESSAGE
            : "Unable to log in. Please try again.",
        );
        return;
      }

      setSuccess("Login successful! Redirecting...");
      router.push("/");
    } catch (error) {
      console.error(error);
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className={styles.scene}>
      <div className={styles.ambient} aria-hidden="true" />
      <div className={styles.lightBeam} aria-hidden="true" />
      <div className={styles.cardGlow} aria-hidden="true" />

      <div className={styles.sceneContent}>
        <section
          className={styles.card}
          aria-labelledby="login-heading"
        >
          <Link href="/" className={styles.brand} aria-label="Govt Mock Test home">
            <span className={styles.brandMark} aria-hidden="true">
              G
            </span>
            <span>Govt Mock Test</span>
          </Link>

          <div className={styles.heading}>
            <p className={styles.cardKicker}>WELCOME BACK</p>
            <h1 id="login-heading">Welcome Back</h1>
            <p className={styles.subtitle}>
              Login to continue your exam preparation.
            </p>
          </div>

          {error && (
            <div id="login-error" className={styles.error} role="alert">
              <span>{error}</span>
              {error === INVALID_CREDENTIALS_MESSAGE && (
                <>
                  {" "}
                  <Link href="/signup" className={styles.errorLink}>
                    Sign up
                  </Link>
                </>
              )}
            </div>
          )}

          {success && (
            <div className={styles.success} role="status">
              {success}
            </div>
          )}

          <form onSubmit={handleLogin} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError("");
                }}
                autoComplete="email"
                required
                disabled={loading}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "login-error" : undefined}
              />
            </div>

            <div className={styles.field}>
              <div className={styles.passwordLabel}>
                <label htmlFor="password">Password</label>
                <Link href="/forgot-password">Forgot password?</Link>
              </div>
              <div className={styles.passwordInput}>
                <input
                  id="password"
                  type={passwordVisible ? "text" : "password"}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError("");
                  }}
                  autoComplete="current-password"
                  required
                  disabled={loading}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? "login-error" : undefined}
                />
                <button
                  type="button"
                  className={styles.eyeButton}
                  onClick={() => setPasswordVisible((visible) => !visible)}
                  aria-label={passwordVisible ? "Hide password" : "Show password"}
                  aria-pressed={passwordVisible}
                >
                  {passwordVisible ? (
                    <svg viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M2.5 10s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5Z" />
                      <circle cx="10" cy="10" r="2" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M3 3 17 17M8.6 5.2A7.4 7.4 0 0 1 10 5c4.8 0 7.5 5 7.5 5a12 12 0 0 1-2.1 2.7M6.2 6.2C3.8 7.5 2.5 10 2.5 10s2.7 5 7.5 5a7.4 7.4 0 0 0 3.1-.7" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className={styles.submitButton}
            >
              <span>{loading ? "Logging in..." : "Login to Dashboard"}</span>
              {!loading && (
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M4 10h12m-5-5 5 5-5 5" />
                </svg>
              )}
            </button>
          </form>

          <p className={styles.register}>
            New to Govt Mock Test? <Link href="/signup">Create an account</Link>
          </p>
          <div className={styles.cardFooter}>
            <span className={styles.footerRule} />
            <span>Built for your next big result</span>
            <span className={styles.footerRule} />
          </div>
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
