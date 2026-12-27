"use client";

import { useEffect, useRef, useState } from "react";
import {
  getNavigatorConnection,
  getNetworkProfile,
  NETWORK_RECONNECTED_EVENT,
} from "@/lib/network-resilience";

type BannerMode = "hidden" | "offline" | "reconnected";

export default function NetworkStatusBanner() {
  const [mode, setMode] = useState<BannerMode>("hidden");
  const wasOfflineRef = useRef(false);
  const clearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncNetworkState = (triggerReconnectNotice: boolean) => {
      const profile = getNetworkProfile();

      if (!profile.isOnline) {
        wasOfflineRef.current = true;
        if (clearTimerRef.current !== null) {
          window.clearTimeout(clearTimerRef.current);
          clearTimerRef.current = null;
        }
        setMode("offline");
        return;
      }

      if (wasOfflineRef.current && triggerReconnectNotice) {
        wasOfflineRef.current = false;
        setMode("reconnected");
        window.dispatchEvent(new CustomEvent(NETWORK_RECONNECTED_EVENT));
        if (clearTimerRef.current !== null) {
          window.clearTimeout(clearTimerRef.current);
        }
        clearTimerRef.current = window.setTimeout(() => {
          setMode("hidden");
          clearTimerRef.current = null;
        }, 3500);
        return;
      }

      wasOfflineRef.current = false;
      setMode("hidden");
    };

    const initialTimer = window.setTimeout(() => {
      if (!navigator.onLine) {
        syncNetworkState(false);
      }
    }, 0);

    const handleOffline = () => syncNetworkState(false);
    const handleOnline = () => syncNetworkState(true);
    const connection = getNavigatorConnection();
    const handleConnectionChange = () => {
      if (navigator.onLine && wasOfflineRef.current) {
        syncNetworkState(true);
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    connection?.addEventListener("change", handleConnectionChange);

    return () => {
      window.clearTimeout(initialTimer);
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      connection?.removeEventListener("change", handleConnectionChange);
    };
  }, []);

  if (mode === "hidden") return null;

  const isOffline = mode === "offline";

  return (
    <div
      className="pointer-events-none fixed inset-x-3 bottom-4 z-[95] flex justify-center sm:inset-x-auto sm:bottom-5 sm:left-5 sm:justify-start"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      <div
        role="status"
        aria-live="polite"
        data-network-status-banner={mode}
        className={`pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium shadow-lg ${
          isOffline
            ? "border-amber-500/40 bg-amber-50 text-amber-950 dark:border-amber-400/35 dark:bg-[#121622]/96 dark:text-amber-100"
            : "border-emerald-500/40 bg-emerald-50 text-emerald-950 dark:border-emerald-400/35 dark:bg-[#0c1b18]/96 dark:text-emerald-100"
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${
            isOffline ? "bg-amber-400" : "bg-emerald-400"
          }`}
        />
        <span className="min-w-0 leading-snug">
          {isOffline
            ? "You’re offline. Active test progress stays saved locally and will sync when you reconnect."
            : "Connection restored — syncing latest updates."}
        </span>
      </div>
    </div>
  );
}
