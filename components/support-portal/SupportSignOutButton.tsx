"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function SupportSignOutButton({
  label = "Sign out",
  redirectTo = "/support-portal/login",
  className = "",
  onSignedOut,
}: {
  label?: string;
  redirectTo?: string;
  className?: string;
  onSignedOut?: () => void;
}) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setError("");

    try {
      const { error: signOutError } = await createClient().auth.signOut();
      if (signOutError) {
        setError("Unable to sign out right now. Please try again.");
        return;
      }

      if (onSignedOut) {
        onSignedOut();
      } else {
        router.replace(redirectTo);
      }
      router.refresh();
    } catch {
      setError("Unable to sign out right now. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={() => void handleSignOut()}
        disabled={signingOut}
        className={
          className ||
          "inline-flex items-center justify-center rounded-xl border border-teal-400/30 bg-teal-500/15 px-4 py-2.5 text-sm font-semibold text-teal-100 transition hover:bg-teal-500/25 disabled:cursor-not-allowed disabled:opacity-60"
        }
      >
        {signingOut ? "Signing out…" : label}
      </button>
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
