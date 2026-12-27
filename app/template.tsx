import type { ReactNode } from "react";
import RouteMotionSurface from "@/components/RouteMotionSurface";

export default function Template({ children }: { children: ReactNode }) {
  return <RouteMotionSurface>{children}</RouteMotionSurface>;
}
