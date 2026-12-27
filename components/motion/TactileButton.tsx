"use client";

import type {
  ButtonHTMLAttributes,
  ReactNode,
  Ref,
} from "react";
import { motion, type MotionProps } from "framer-motion";
import { cardInteractionSpring } from "@/lib/spatial-motion";

type TactileButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  keyof MotionProps
> & {
  children: ReactNode;
  hoverLift?: boolean;
  transition?: MotionProps["transition"];
  ref?: Ref<HTMLButtonElement>;
};

export default function TactileButton({
  children,
  hoverLift = false,
  disabled,
  ref,
  transition = cardInteractionSpring,
  ...props
}: TactileButtonProps) {
  return (
    <motion.button
      {...props}
      ref={ref}
      disabled={disabled}
      whileHover={hoverLift && !disabled ? { y: -2 } : undefined}
      whileTap={disabled ? undefined : { scale: 0.975 }}
      transition={transition}
    >
      {children}
    </motion.button>
  );
}
