import type { LinkProps } from "next/link";

export type CenterNavHref = "/" | "/exams" | "/dashboard";

export const CENTER_NAV_ROUTES: readonly CenterNavHref[] = [
  "/",
  "/exams",
  "/dashboard",
];

const CENTER_NAV_ORDER: Record<CenterNavHref, number> = {
  "/": 0,
  "/exams": 1,
  "/dashboard": 2,
};

export function getNavigationMotionPath(href: LinkProps["href"]) {
  const hrefPath =
    typeof href === "string" ? href : (href.pathname ?? "");
  if (!hrefPath.startsWith("/") || hrefPath.startsWith("//")) return null;

  const pathname = hrefPath.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  return pathname;
}

export function resolveCenterNavTab(pathname: string): CenterNavHref | null {
  if (pathname === "/") return "/";
  if (pathname.startsWith("/exams") || pathname.startsWith("/test/")) {
    return "/exams";
  }
  if (
    pathname === "/dashboard" ||
    (pathname.startsWith("/dashboard/") &&
      !pathname.startsWith("/dashboard/wallet"))
  ) {
    return "/dashboard";
  }
  return null;
}

export function resolveCenterNavTransition(
  fromPathname: string,
  toPathname: string,
): { direction: "forward" | "backward" } | null {
  const fromTab = resolveCenterNavTab(fromPathname);
  const toTab = resolveCenterNavTab(toPathname);
  if (!fromTab || !toTab || fromTab === toTab) {
    return null;
  }
  return {
    direction:
      CENTER_NAV_ORDER[toTab] >= CENTER_NAV_ORDER[fromTab]
        ? "forward"
        : "backward",
  };
}
