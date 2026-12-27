"use client";

import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import type { ReactNode } from "react";
import { spatialSpring } from "@/lib/spatial-motion";

type MotionPresenceProps = {
  present: boolean;
  children: ReactNode;
  spatial?: boolean;
};

function PresenceContent({
  children,
  spatial,
}: {
  children: ReactNode;
  spatial: boolean;
}) {
  const isPresent = useIsPresent();
  const open = spatial ? { opacity: 1, y: 0, scale: 1 } : { opacity: 1 };
  const closed = spatial ? { opacity: 0, y: 8, scale: 0.98 } : { opacity: 0 };

  return (
    <motion.div
      className="motion-presence"
      data-motion-presence=""
      data-state={isPresent ? "open" : "closing"}
      aria-hidden={!isPresent}
      inert={!isPresent}
      initial={closed}
      animate={open}
      exit={closed}
      transition={spatialSpring}
    >
      {children}
    </motion.div>
  );
}

export default function MotionPresence({
  present,
  children,
  spatial = true,
}: MotionPresenceProps) {
  return (
    <AnimatePresence initial={false}>
      {present && (
        <PresenceContent key="presence" spatial={spatial}>
          {children}
        </PresenceContent>
      )}
    </AnimatePresence>
  );
}
