export const EXAM_FLIP_DURATION_MS = 220;
export const EXAM_FLIP_EASING = "cubic-bezier(0.2, 0.9, 0.25, 1)";

export type ExamFlipRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function computeExamFlipInverseTransform(
  rect: ExamFlipRect,
  viewportWidth: number,
  viewportHeight: number,
): string {
  const targetWidth = Math.max(1, viewportWidth);
  const targetHeight = Math.max(1, viewportHeight);
  const safeWidth = Math.max(24, Math.round(rect.width));
  const safeHeight = Math.max(24, Math.round(rect.height));
  const scaleX = Math.max(0.04, Math.min(1, safeWidth / targetWidth));
  const scaleY = Math.max(0.04, Math.min(1, safeHeight / targetHeight));

  return `translate3d(${Math.round(rect.left)}px, ${Math.round(rect.top)}px, 0) scale(${scaleX.toFixed(5)}, ${scaleY.toFixed(5)})`;
}

export function prefersExamFlipReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
