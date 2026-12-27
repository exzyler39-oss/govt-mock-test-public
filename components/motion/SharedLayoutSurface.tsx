"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { spatialSpring } from "@/lib/spatial-motion";

export default function SharedLayoutSurface({
  children,
  className,
  layoutId,
}: {
  children: ReactNode;
  className?: string;
  layoutId: string;
}) {
  return (
    <motion.div
      layoutId={layoutId}
      className={className}
      style={{ borderRadius: 0 }}
      transition={{ layout: spatialSpring }}
    >
      {children}
    </motion.div>
  );
}
