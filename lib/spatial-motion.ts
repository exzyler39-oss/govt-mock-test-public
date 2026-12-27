export const APPLE_EASE = [0.22, 1, 0.36, 1] as const;
export const SHEET_EASE = [0.32, 0.72, 0, 1] as const;
export const CINEMATIC_EASE = [0.19, 1, 0.22, 1] as const;

export const MOTION_DURATIONS = {
  micro: 0.14,
  control: 0.18,
  popover: 0.2,
  modal: 0.24,
  page: 0.26,
  stage: 0.36,
  exit: 0.165,
  theme: 0.32,
} as const;

export const ROUTE_MOTION = {
  exitDurationMs: 165,
  enterDurationMs: 360,
  navDurationMs: 300,
  sharedDurationMs: 380,
  backDurationMs: 310,
} as const;

export const STAGGER_MOTION = {
  baseDelayMs: 30,
  stepMs: 38,
  maxCapStep: 6,
} as const;

export const spatialSpring = {
  type: "spring",
  stiffness: 380,
  damping: 32,
  mass: 0.9,
} as const;

export const cardInteractionSpring = {
  type: "spring",
  stiffness: 520,
  damping: 44,
  mass: 0.8,
} as const;

export const menuInteractionSpring = {
  type: "spring",
  stiffness: 560,
  damping: 44,
  mass: 0.75,
} as const;

export const paletteMorphSpring = {
  type: "spring",
  duration: 0.18,
  bounce: 0.04,
} as const;

export const popoverMotionProps = {
  initial: { opacity: 0, y: -6, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -4, scale: 0.98 },
  transition: { duration: MOTION_DURATIONS.popover, ease: APPLE_EASE },
} as const;

export const modalBackdropMotionProps = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: MOTION_DURATIONS.popover, ease: "easeOut" },
} as const;

export const modalPanelMotionProps = {
  initial: { opacity: 0, y: 12, scale: 0.972 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 8, scale: 0.982 },
  transition: { duration: MOTION_DURATIONS.modal, ease: SHEET_EASE },
} as const;

export const tabContentMotionProps = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: MOTION_DURATIONS.control, ease: APPLE_EASE },
} as const;

export function getMockTestLayoutId(
  examSlug: string,
  testId: number | string,
) {
  return `mock-test-${examSlug}-${testId}`;
}
