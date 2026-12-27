"use client";

import Link from "@/components/MotionLink";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { resolveUserDisplayName } from "@/lib/user-profile";
import {
  useNavigationMotion,
  useNavigationRouteTransition,
} from "@/components/NavigationMotionProvider";
import { useOptionalHeaderSpringMorph } from "@/components/motion/HeaderControlSpringMorph";
import {
  prewarmDashboardRouteData,
  prewarmHeaderRouteData,
} from "@/lib/header-route-cache";
import {
  resolveCenterNavTab,
  type CenterNavHref,
} from "@/lib/navigation-motion";
import {
  computeNavPillTransform,
  getActiveHeaderSpringConfig,
  NAV_PILL_BASE_WIDTH,
  stepScalarHarmonicSpring,
} from "@/lib/spring-morph-engine";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import { useOptionalPremiumStatus } from "@/components/PremiumStatusProvider";
import NotificationBell from "@/components/notifications/NotificationBell";
import WalletNavbarControl from "@/components/wallet/WalletNavbarControl";
import ThemeToggle from "@/components/ThemeToggle";
import TactileButton from "@/components/motion/TactileButton";
import { menuInteractionSpring } from "@/lib/spatial-motion";
import styles from "./SiteNavigation.module.css";

const navigationLinks = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/exams", label: "Exams", icon: "exams" },
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
] as const;

const accountLinks = [
  { href: "/subscription", label: "Premium", icon: "premium" },
] as const;

type NavIconName =
  | (typeof navigationLinks)[number]["icon"]
  | (typeof accountLinks)[number]["icon"]
  | "login"
  | "notifications"
  | "profile"
  | "signup"
  | "wallet";

function NavIcon({ name }: { name: NavIconName }) {
  const paths: Record<NavIconName, ReactNode> = {
    home: (
      <>
        <path d="m3 10 9-7 9 7" />
        <path d="M5 9v11h14V9M9 20v-7h6v7" />
      </>
    ),
    exams: (
      <>
        <path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 1 4 16.5z" />
        <path d="M4 16.5A2.5 2.5 0 0 1 6.5 14H20M8 6h8M8 9h6" />
      </>
    ),
    dashboard: (
      <>
        <rect x="3" y="3" width="8" height="8" rx="1.5" />
        <rect x="13" y="3" width="8" height="5" rx="1.5" />
        <rect x="13" y="10" width="8" height="11" rx="1.5" />
        <rect x="3" y="13" width="8" height="8" rx="1.5" />
      </>
    ),
    premium: (
      <>
        <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
      </>
    ),
    login: (
      <>
        <path d="M10 17l5-5-5-5M15 12H3" />
        <path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
      </>
    ),
    notifications: (
      <>
        <path d="M6.8 9a5.2 5.2 0 1 1 10.4 0c0 5.4 2.2 7 2.2 7H4.6s2.2-1.6 2.2-7" />
        <path d="M10.3 20a1.9 1.9 0 0 0 3.4 0" />
      </>
    ),
    profile: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20c1.4-3.1 4.2-4.7 8-4.7s6.6 1.6 8 4.7" />
      </>
    ),
    signup: (
      <>
        <circle cx="9" cy="8" r="4" />
        <path d="M2 21a7 7 0 0 1 14 0M19 8v6m-3-3h6" />
      </>
    ),
    wallet: (
      <>
        <path d="M19 7V5.5A2.5 2.5 0 0 0 16.5 3h-11A2.5 2.5 0 0 0 3 5.5v13A2.5 2.5 0 0 0 5.5 21H19a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 4.5" />
        <path d="M17 14h.01" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      className={styles.navIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function isCurrentPath(pathname: string, href: string) {
  const centerTab = resolveCenterNavTab(pathname);
  if (href === "/" || href === "/exams" || href === "/dashboard") {
    return centerTab === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function HomeSiteNavigation() {
  const pathname = usePathname() ?? "/";
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const { exitingDirection } = useNavigationRouteTransition();
  const isRouteTransitioning = exitingDirection !== null;
  const { user, profile, profileUserId, avatarUrl, avatarUserId, authLoading } =
    useNavigationProfile();
  const premiumContext = useOptionalPremiumStatus();
  const isPremiumActive = Boolean(
    !authLoading && user && premiumContext?.status === "active",
  );
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [loadedAvatarUrl, setLoadedAvatarUrl] = useState<string | null>(null);
  const [openMenuPathname, setOpenMenuPathname] = useState<string | null>(null);
  const isMenuOpen = openMenuPathname === pathname;

  useEffect(() => {
    const desktopBreakpoint = window.matchMedia("(min-width: 1101px)");
    function closeMenuOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) setOpenMenuPathname(null);
    }

    desktopBreakpoint.addEventListener("change", closeMenuOnDesktop);
    return () => {
      desktopBreakpoint.removeEventListener("change", closeMenuOnDesktop);
    };
  }, []);

  useLayoutEffect(() => {
    document.body.style.overflow = "";
    document.documentElement.style.overflow = "";
    document.body.style.pointerEvents = "";
  }, [pathname]);

  useEffect(() => {
    if (!isMenuOpen) return;

    const previousOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenMenuPathname(null);
        if (window.matchMedia("(max-width: 1100px)").matches) {
          window.requestAnimationFrame(() =>
            menuButtonRef.current?.focus({ preventScroll: true }),
          );
        }
      } else if (event.key === "Tab") {
        const focusableElements =
          drawerRef.current?.querySelectorAll<HTMLElement>(
            "a[href], button:not([disabled])",
          );
        if (!focusableElements?.length) return;

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        if (event.shiftKey && document.activeElement === firstElement) {
          event.preventDefault();
          lastElement.focus();
        } else if (!event.shiftKey && document.activeElement === lastElement) {
          event.preventDefault();
          firstElement.focus();
        }
      }
    }

    drawerCloseRef.current?.focus();
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow =
        previousOverflow === "hidden" ? "" : previousOverflow;
      document.documentElement.style.overflow =
        previousHtmlOverflow === "hidden" ? "" : previousHtmlOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMenuOpen]);

  function closeMenu(restoreFocus = false) {
    setOpenMenuPathname(null);
    if (restoreFocus && window.matchMedia("(max-width: 1100px)").matches) {
      window.requestAnimationFrame(() =>
        menuButtonRef.current?.focus({ preventScroll: true }),
      );
    }
  }

  function toggleMenu() {
    if (isMenuOpen) {
      closeMenu(true);
      return;
    }

    setOpenMenuPathname(pathname);
  }

  const currentProfile = user && profileUserId === user.id ? profile : null;
  const displayName = user ? resolveUserDisplayName(user, currentProfile) : "";
  const avatarInitial = displayName.charAt(0).toUpperCase();
  const currentAvatarUrl =
    user && avatarUserId === user.id && avatarUrl !== failedAvatarUrl
      ? avatarUrl
      : null;
  function linkClass(href: string) {
    return isCurrentPath(pathname, href) ? styles.activeLink : undefined;
  }
  const desktopNavRef = useRef<HTMLElement | null>(null);
  const slidingPillRef = useRef<HTMLSpanElement | null>(null);
  const centerTabRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [optimisticNav, setOptimisticNav] = useState<{
    targetHref: CenterNavHref;
    fromPath: string;
  } | null>(null);
  const effectiveCenterNavPath =
    optimisticNav && optimisticNav.fromPath === pathname
      ? optimisticNav.targetHref
      : pathname;
  const pathnameRef = useRef(effectiveCenterNavPath);
  const optimisticTimerRef = useRef<number | null>(null);
  const pillAnimRef = useRef<{
    rafId: number | null;
    safetyTimeoutId: number | null;
    x: number;
    vx: number;
    y: number;
    width: number;
    vw: number;
    initialized: boolean;
    visible: boolean;
    activeHref: string | null;
  }>({
    rafId: null,
    safetyTimeoutId: null,
    x: 0,
    vx: 0,
    y: 0,
    width: NAV_PILL_BASE_WIDTH,
    vw: 0,
    initialized: false,
    visible: false,
    activeHref: null,
  });

  const stopPillSpring = useCallback(() => {
    const anim = pillAnimRef.current;
    if (anim.rafId !== null) {
      window.cancelAnimationFrame(anim.rafId);
      anim.rafId = null;
    }
    if (anim.safetyTimeoutId !== null) {
      window.clearTimeout(anim.safetyTimeoutId);
      anim.safetyTimeoutId = null;
    }
    if (slidingPillRef.current) {
      slidingPillRef.current.style.willChange = "auto";
    }
  }, []);

  const syncCenterPillToPathname = useCallback(
    (animate: boolean) => {
      const navEl = desktopNavRef.current;
      const pillEl = slidingPillRef.current;
      if (!navEl || !pillEl) return;

      navEl.dataset.pillReady = "true";
      const activeHref = resolveCenterNavTab(pathnameRef.current);
      const anim = pillAnimRef.current;

      const snapHidden = () => {
        stopPillSpring();
        anim.visible = false;
        anim.activeHref = null;
        anim.vx = 0;
        anim.vw = 0;
        pillEl.style.opacity = "0";
        pillEl.style.willChange = "auto";
      };

      if (!activeHref) {
        snapHidden();
        return;
      }

      const tabEl = centerTabRefs.current[activeHref];
      if (!tabEl) {
        snapHidden();
        return;
      }

      const navRect = navEl.getBoundingClientRect();
      const tabRect = tabEl.getBoundingClientRect();
      if (navRect.width <= 0 || tabRect.width <= 0) {
        snapHidden();
        return;
      }

      const targetX = tabRect.left - navRect.left;
      const targetY = tabRect.top - navRect.top + (tabRect.height - 40) / 2;
      const targetWidth = tabRect.width;

      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const shouldAnimate =
        animate &&
        anim.initialized &&
        anim.visible &&
        !prefersReducedMotion &&
        anim.activeHref !== activeHref;

      if (!shouldAnimate) {
        stopPillSpring();
        anim.x = targetX;
        anim.vx = 0;
        anim.y = targetY;
        anim.width = targetWidth;
        anim.vw = 0;
        anim.initialized = true;
        anim.visible = true;
        anim.activeHref = activeHref;
        pillEl.style.opacity = "1";
        pillEl.style.willChange = "auto";
        pillEl.style.transform = computeNavPillTransform(
          targetX,
          targetY,
          targetWidth,
        );
        return;
      }

      stopPillSpring();
      anim.initialized = true;
      anim.visible = true;
      anim.activeHref = activeHref;
      anim.y = targetY;
      pillEl.style.opacity = "1";
      pillEl.style.willChange = "transform";

      const config = getActiveHeaderSpringConfig();
      let lastTime = performance.now();

      const finalize = () => {
        anim.rafId = null;
        if (anim.safetyTimeoutId !== null) {
          window.clearTimeout(anim.safetyTimeoutId);
          anim.safetyTimeoutId = null;
        }
        anim.x = targetX;
        anim.vx = 0;
        anim.y = targetY;
        anim.width = targetWidth;
        anim.vw = 0;
        pillEl.style.transform = computeNavPillTransform(
          targetX,
          targetY,
          targetWidth,
        );
        pillEl.style.willChange = "auto";
      };

      const tick = (now: number) => {
        const dtSeconds = (now - lastTime) / 1000;
        lastTime = now;

        const stepX = stepScalarHarmonicSpring(
          { position: anim.x, velocity: anim.vx },
          targetX,
          config,
          dtSeconds,
        );
        const stepW = stepScalarHarmonicSpring(
          { position: anim.width, velocity: anim.vw },
          targetWidth,
          config,
          dtSeconds,
        );

        anim.x = stepX.position;
        anim.vx = stepX.velocity;
        anim.width = stepW.position;
        anim.vw = stepW.velocity;

        pillEl.style.transform = computeNavPillTransform(
          anim.x,
          targetY,
          anim.width,
        );

        if (stepX.settled && stepW.settled) {
          finalize();
          return;
        }

        anim.rafId = window.requestAnimationFrame(tick);
      };

      anim.rafId = window.requestAnimationFrame(tick);
      anim.safetyTimeoutId = window.setTimeout(finalize, 520);
    },
    [stopPillSpring],
  );

  useLayoutEffect(() => {
    pathnameRef.current = effectiveCenterNavPath;
    syncCenterPillToPathname(true);
  }, [effectiveCenterNavPath, syncCenterPillToPathname]);

  useEffect(() => {
    if (optimisticTimerRef.current !== null) {
      window.clearTimeout(optimisticTimerRef.current);
      optimisticTimerRef.current = null;
    }
    queueMicrotask(() => {
      setOptimisticNav(null);
    });
  }, [pathname]);

  useEffect(() => {
    const clearOnPopState = () => {
      if (optimisticTimerRef.current !== null) {
        window.clearTimeout(optimisticTimerRef.current);
        optimisticTimerRef.current = null;
      }
      setOptimisticNav(null);
    };
    window.addEventListener("popstate", clearOnPopState);
    return () => {
      window.removeEventListener("popstate", clearOnPopState);
      if (optimisticTimerRef.current !== null) {
        window.clearTimeout(optimisticTimerRef.current);
        optimisticTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const navEl = desktopNavRef.current;
    if (!navEl) return;

    const snap = () => syncCenterPillToPathname(false);
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(snap) : null;
    observer?.observe(navEl);
    window.addEventListener("resize", snap);
    if (document.fonts?.ready) {
      void document.fonts.ready.then(snap).catch(() => undefined);
    }

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", snap);
      stopPillSpring();
    };
  }, [stopPillSpring, syncCenterPillToPathname]);

  const headerSpring = useOptionalHeaderSpringMorph();
  const { prefetchAllowed, prefetchRoute } = useNavigationMotion();

  // Eagerly prefetch center tabs (Home, Exams, Dashboard) immediately on mount so
  // switching tabs in production opens from pre-loaded chunks & RSC payloads cleanly.
  useEffect(() => {
    if (!prefetchAllowed) return;
    prefetchRoute("/", true);
    prefetchRoute("/exams", true);
    prefetchRoute("/dashboard", true);
    prewarmDashboardRouteData(user?.id);
  }, [prefetchAllowed, prefetchRoute, user?.id]);

  // Prefetch and warm-hydrate top-right header routes once auth settles so first click
  // opens straight into real pre-hydrated content with zero skeleton flash.
  useEffect(() => {
    if (authLoading || !prefetchAllowed) return;
    const timer = window.setTimeout(() => {
      prefetchRoute("/subscription", true);
      prefetchRoute("/wallet", true);
      prefetchRoute("/profile", true);
      prewarmHeaderRouteData("subscription", user?.id);
      if (user?.id) {
        prefetchRoute("/dashboard/wallet", true);
        prefetchRoute("/notifications", true);
        prewarmHeaderRouteData("wallet", user.id);
        prewarmHeaderRouteData("notifications", user.id);
        prewarmHeaderRouteData("profile", user.id);
        prewarmDashboardRouteData(user.id);
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [authLoading, prefetchAllowed, prefetchRoute, user?.id]);

  return (
    <>
      <button
        type="button"
        data-site-navigation
        className={`${styles.backdrop} ${isMenuOpen ? styles.backdropOpen : ""}`}
        aria-label="Close navigation menu"
        aria-hidden={!isMenuOpen}
        tabIndex={-1}
        inert={!isMenuOpen}
        onClick={() => closeMenu(false)}
      />
      <header data-site-navigation className={styles.header}>
        <div
          aria-hidden="true"
          className={`${styles.routeProgressBar} ${isRouteTransitioning ? styles.routeProgressBarActive : ""}`}
        />
        <div className={styles.inner} inert={isMenuOpen}>
          <Link
            href="/"
            className={styles.brand}
            aria-label="Govt Mock Test home"
            onClick={() => closeMenu(false)}
          >
            <span className={styles.brandMark}>G</span>
            <span className={styles.brandCopy}>
              <span>Govt Mock Test</span>
              <span>EXAM PREP PORTAL</span>
            </span>
          </Link>

          <nav
            ref={desktopNavRef}
            className={styles.desktopNav}
            aria-label="Main navigation"
          >
            <span
              ref={slidingPillRef}
              className={styles.slidingNavPill}
              data-nav-sliding-pill="true"
              aria-hidden="true"
            />
            {navigationLinks.map((item) => {
              const active = isCurrentPath(effectiveCenterNavPath, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={true}
                  ref={(node) => {
                    centerTabRefs.current[item.href] = node;
                  }}
                  onPointerEnter={() => {
                    if (item.href === "/exams" || item.href === "/dashboard") {
                      prewarmDashboardRouteData(user?.id);
                    }
                  }}
                  onClick={(event) => {
                    if (
                      event.button === 0 &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey
                    ) {
                      const currentResolved = resolveCenterNavTab(pathname);
                      if (currentResolved !== item.href) {
                        if (optimisticTimerRef.current !== null) {
                          window.clearTimeout(optimisticTimerRef.current);
                        }
                        setOptimisticNav({
                          targetHref: item.href,
                          fromPath: pathname,
                        });
                        optimisticTimerRef.current = window.setTimeout(() => {
                          optimisticTimerRef.current = null;
                          setOptimisticNav(null);
                        }, 2400);
                      }
                    }
                  }}
                  data-active={active ? "true" : undefined}
                  className={`${styles.navLink} ${active ? styles.activeLink : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  <span className={styles.navLinkLabel}>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className={styles.themeAction}>
            <ThemeToggle align="center" />
          </div>

          <div className={styles.desktopActions}>
            {accountLinks.map((item) => {
              const active = isCurrentPath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={true}
                  onPointerEnter={() =>
                    prewarmHeaderRouteData("subscription", user?.id)
                  }
                  onFocus={() =>
                    prewarmHeaderRouteData("subscription", user?.id)
                  }
                  onClick={(event) => {
                    prewarmHeaderRouteData("subscription", user?.id);
                    if (
                      event.button === 0 &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey
                    ) {
                      headerSpring?.openFromHeaderTrigger({
                        kind: "subscription",
                        anchorElement: event.currentTarget,
                        targetHref: item.href,
                      });
                    }
                  }}
                  className={`${styles.navLink} ${styles.premiumLink} ${active ? styles.activeLink : ""}`}
                  aria-current={active ? "page" : undefined}
                  aria-label={
                    item.href === "/subscription" && isPremiumActive
                      ? "Premium (Active)"
                      : undefined
                  }
                >
                  {active && (
                    <span className={styles.activePill} aria-hidden="true" />
                  )}
                  <span className={styles.navLinkContent}>
                    <NavIcon name={item.icon} />
                    {item.label}
                    {item.href === "/subscription" && isPremiumActive && (
                      <span className={styles.premiumActiveBadge}>Active</span>
                    )}
                  </span>
                </Link>
              );
            })}
            {!authLoading && !user && (
              <>
                <Link href="/login" className={styles.loginLink}>
                  Log in
                </Link>
                <Link href="/signup" className={styles.signupLink}>
                  Create account
                </Link>
              </>
            )}
          </div>

          <div className={styles.utilityActions}>
            <WalletNavbarControl key={user?.id ?? "guest"} userId={user?.id ?? null} />
            {!authLoading && user && <NotificationBell userId={user.id} />}
            <Link
              href="/profile"
              prefetch={true}
              onPointerEnter={() => prewarmHeaderRouteData("profile", user?.id)}
              onFocus={() => prewarmHeaderRouteData("profile", user?.id)}
              onClick={(event) => {
                prewarmHeaderRouteData("profile", user?.id);
                if (
                  event.button === 0 &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.shiftKey &&
                  !event.altKey
                ) {
                  headerSpring?.openFromHeaderTrigger({
                    kind: "profile",
                    anchorElement: event.currentTarget,
                    targetHref: "/profile",
                  });
                }
              }}
              className={styles.avatarLink}
              aria-label={user ? `Open profile for ${displayName}` : "Account"}
              title={user?.email ?? "Account"}
            >
              <span className={styles.avatar}>
                <span className={styles.avatarFallback}>
                  {user ? avatarInitial || "S" : <NavIcon name="profile" />}
                </span>
                {currentAvatarUrl && (
                  <Image
                    src={currentAvatarUrl}
                    alt={`${displayName}'s profile picture`}
                    className={`${styles.avatarImage} ${loadedAvatarUrl === currentAvatarUrl ? styles.avatarImageLoaded : ""}`}
                    width={30}
                    height={30}
                    priority
                    unoptimized
                    onLoad={() => setLoadedAvatarUrl(currentAvatarUrl)}
                    onError={() => setFailedAvatarUrl(currentAvatarUrl)}
                  />
                )}
              </span>
            </Link>
          </div>

          <div className={styles.mobileActions}>
            <TactileButton
              ref={menuButtonRef}
              type="button"
              className={`${styles.menuButton} ${isMenuOpen ? styles.menuButtonOpen : ""}`}
              aria-label={isMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={isMenuOpen}
              aria-controls="site-mobile-navigation"
              transition={menuInteractionSpring}
              onClick={toggleMenu}
            >
              <span />
              <span />
              <span />
            </TactileButton>
          </div>
        </div>
      </header>

      <div
        id="site-mobile-navigation"
        ref={drawerRef}
        data-site-navigation
        className={`${styles.mobilePanel} ${isMenuOpen ? styles.mobilePanelOpen : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Site navigation"
        aria-hidden={!isMenuOpen}
        inert={!isMenuOpen}
      >
        <div className={styles.panelHeader}>
          <div>
            <p className={styles.panelEyebrow}>NAVIGATION</p>
            <p className={styles.panelTitle}>Govt Mock Test</p>
          </div>
          <button
            ref={drawerCloseRef}
            type="button"
            className={styles.panelClose}
            aria-label="Close navigation panel"
            onClick={() => closeMenu(true)}
          >
            <span />
            <span />
          </button>
        </div>

        <nav className={styles.mobileNav} aria-label="Main navigation">
          {[...navigationLinks, ...accountLinks].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`${styles.mobileLink} ${linkClass(item.href) ?? ""}`}
              aria-current={
                isCurrentPath(pathname, item.href) ? "page" : undefined
              }
              onClick={() => closeMenu(false)}
            >
              <NavIcon name={item.icon} />
              <span>
                {item.label}
                {item.href === "/subscription" && isPremiumActive ? " · Active" : ""}
              </span>
              <span className={styles.linkArrow} aria-hidden="true">
                →
              </span>
            </Link>
          ))}
          <Link
            href={user ? "/dashboard/wallet" : "/wallet"}
            className={`${styles.mobileLink} ${linkClass(user ? "/dashboard/wallet" : "/wallet") ?? ""}`}
            aria-current={
              isCurrentPath(pathname, "/dashboard/wallet") ||
              isCurrentPath(pathname, "/wallet")
                ? "page"
                : undefined
            }
            onClick={() => closeMenu(false)}
          >
            <NavIcon name="wallet" />
            <span>Referral Wallet</span>
            <span className={styles.linkArrow} aria-hidden="true">
              →
            </span>
          </Link>
          {!authLoading && user && (
            <Link
              href="/notifications"
              className={`${styles.mobileLink} ${linkClass("/notifications") ?? ""}`}
              aria-current={
                isCurrentPath(pathname, "/notifications") ? "page" : undefined
              }
              onClick={() => closeMenu(false)}
            >
              <NavIcon name="notifications" />
              <span>Notifications</span>
              <span className={styles.linkArrow} aria-hidden="true">
                →
              </span>
            </Link>
          )}
        </nav>

        {!authLoading && !user && (
          <>
            <div className={styles.panelDivider} />
            <p className={styles.panelEyebrow}>YOUR ACCOUNT</p>
            <div className={styles.mobileAuthActions}>
              <Link
                href="/login"
                className={styles.mobileLogin}
                onClick={() => closeMenu(false)}
              >
                <NavIcon name="login" />
                Log in
              </Link>
              <Link
                href="/signup"
                className={styles.mobileSignup}
                onClick={() => closeMenu(false)}
              >
                Create account
                <span aria-hidden="true">→</span>
              </Link>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function shouldShowSiteNavigation(pathname: string) {
  if (pathname === "/") return true;
  if (/^\/exams\/topic-wise\/[^/]+\/custom(\/|$)/.test(pathname)) {
    return false;
  }
  return (
    pathname === "/profile" ||
    pathname.startsWith("/profile/") ||
    pathname === "/dashboard" ||
    pathname.startsWith("/dashboard/") ||
    pathname === "/wallet" ||
    pathname.startsWith("/wallet/") ||
    pathname === "/notifications" ||
    pathname.startsWith("/notifications/") ||
    pathname === "/exams" ||
    pathname.startsWith("/exams/") ||
    pathname === "/subscription" ||
    pathname.startsWith("/subscription/")
  );
}

export default function SiteNavigation() {
  const pathname = usePathname() ?? "/";

  if (!shouldShowSiteNavigation(pathname)) return null;

  return <HomeSiteNavigation />;
}
