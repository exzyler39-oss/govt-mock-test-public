"use client";

import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { OPEN_SUPPORT_TICKET_EVENT } from "@/lib/notifications-client";
import { createPortal } from "react-dom";
import { isUuid } from "@/lib/support";

function subscribeToPortalRoot() {
  return () => {};
}

function getPortalRoot(): HTMLElement | null {
  return document.body;
}

function getServerPortalRoot(): HTMLElement | null {
  return null;
}

const SupportCenter = dynamic(() => import("@/components/SupportCenter"), {
  ssr: false,
  loading: () => (
    <div
      className="fixed bottom-4 right-4 z-[100] sm:bottom-6 sm:right-6"
      style={{
        paddingBottom: "env(safe-area-inset-bottom, 0px)",
        paddingRight: "env(safe-area-inset-right, 0px)",
      }}
    >
      <button
        type="button"
        disabled
        aria-label="Opening support center"
        className="flex items-center justify-center rounded-full border border-cyan-400/35 bg-slate-950/90 p-3 text-sm font-bold text-white shadow-[0_20px_50px_rgba(34,211,238,0.22)]"
      >
        <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-[radial-gradient(circle,_rgba(34,211,238,0.28),_rgba(168,85,247,0.2)_42%,_transparent_72%)] text-lg text-cyan-200 animate-pulse">
          ✦
        </span>
      </button>
    </div>
  ),
});

function preloadSupportCenter() {
  void import("@/components/SupportCenter");
}

function HomeSupportLauncherInner({ portalRoot }: { portalRoot: HTMLElement }) {
  const searchParams = useSearchParams();
  const rawSupportTicket = searchParams?.get("supportTicket")?.trim() ?? null;
  const urlTicketId =
    rawSupportTicket && isUuid(rawSupportTicket)
      ? rawSupportTicket.toLowerCase()
      : null;

  const [hasOpened, setHasOpened] = useState(false);
  const [open, setOpen] = useState(false);
  const [dismissedTicketId, setDismissedTicketId] = useState<string | null>(null);
  const [eventTicketId, setEventTicketId] = useState<string | null>(null);
  const [requestNonce, setRequestNonce] = useState(0);

  useEffect(() => {
    function handleOpenTicketEvent(event: Event) {
      const ticketId = (
        event as CustomEvent<{ ticketId?: string }>
      ).detail?.ticketId?.trim();
      if (!ticketId || !isUuid(ticketId)) return;
      const normalized = ticketId.toLowerCase();
      setDismissedTicketId(null);
      setHasOpened(true);
      setOpen(true);
      setEventTicketId(normalized);
      setRequestNonce((count) => count + 1);
    }

    window.addEventListener(OPEN_SUPPORT_TICKET_EVENT, handleOpenTicketEvent);
    return () => {
      window.removeEventListener(
        OPEN_SUPPORT_TICKET_EVENT,
        handleOpenTicketEvent,
      );
    };
  }, []);

  const activeRequestedTicketId = eventTicketId ?? urlTicketId;
  const effectiveHasOpened = hasOpened || activeRequestedTicketId !== null;
  const effectiveOpen =
    open || (urlTicketId !== null && dismissedTicketId !== urlTicketId);

  function handleOpenChange(nextOpen: boolean) {
    setHasOpened(true);
    setOpen(nextOpen);
    if (!nextOpen) {
      setEventTicketId(null);
      if (urlTicketId) {
        setDismissedTicketId(urlTicketId);
      }
    }
  }

  if (effectiveHasOpened) {
    return createPortal(
      <SupportCenter
        open={effectiveOpen}
        onOpenChange={handleOpenChange}
        requestedTicketId={activeRequestedTicketId}
        requestNonce={requestNonce}
      />,
      portalRoot,
    );
  }

  return createPortal(
    <div
      className="fixed bottom-4 right-4 z-[100] sm:bottom-6 sm:right-6"
      style={{
        paddingBottom: "env(safe-area-inset-bottom, 0px)",
        paddingRight: "env(safe-area-inset-right, 0px)",
      }}
    >
      <button
        type="button"
        aria-label="Open support center"
        aria-expanded={false}
        aria-controls="support-center-panel"
        onPointerEnter={preloadSupportCenter}
        onFocus={preloadSupportCenter}
        onClick={() => handleOpenChange(true)}
        className="group relative flex items-center justify-center rounded-full border border-cyan-400/20 bg-slate-950/80 p-3 text-sm font-bold text-white shadow-[0_20px_50px_rgba(34,211,238,0.18)] backdrop-blur-xl transition duration-300 hover:-translate-y-0.5 hover:border-cyan-400/35 hover:bg-slate-900/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-[radial-gradient(circle,_rgba(34,211,238,0.24),_rgba(168,85,247,0.18)_42%,_transparent_72%)] text-lg text-cyan-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_0_20px_rgba(34,211,238,0.25)] transition group-hover:scale-110">
          ✦
        </span>
      </button>
    </div>,
    portalRoot,
  );
}

export default function HomeSupportLauncher() {
  const portalRoot = useSyncExternalStore(
    subscribeToPortalRoot,
    getPortalRoot,
    getServerPortalRoot,
  );

  if (!portalRoot) return null;

  return (
    <Suspense fallback={null}>
      <HomeSupportLauncherInner portalRoot={portalRoot} />
    </Suspense>
  );
}
