export type HeaderSpringPresetId =
  | "ios-native"
  | "snappy-pro"
  | "silky-sheet";

export type SpringPhysicsConfig = {
  id: HeaderSpringPresetId;
  label: string;
  stiffness: number;
  damping: number;
  mass: number;
};

export const HEADER_SPRING_PRESETS: Record<
  HeaderSpringPresetId,
  SpringPhysicsConfig
> = {
  "ios-native": {
    id: "ios-native",
    label: "iOS Native",
    stiffness: 360,
    damping: 38,
    mass: 1,
  },
  "snappy-pro": {
    id: "snappy-pro",
    label: "Snappy Pro",
    stiffness: 460,
    damping: 42,
    mass: 0.92,
  },
  "silky-sheet": {
    id: "silky-sheet",
    label: "Silky Sheet",
    stiffness: 270,
    damping: 33,
    mass: 1.05,
  },
};

export const DEFAULT_HEADER_SPRING_PRESET: HeaderSpringPresetId = "ios-native";
const HEADER_SPRING_PRESET_STORAGE_KEY = "govt-mock-header-spring-preset";

export type HarmonicSpringState = {
  position: number;
  velocity: number;
  settled: boolean;
};

export type HeaderMorphBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type HeaderMorphTransforms = {
  outerTransform: string;
  innerCounterTransform: string;
  opacity: number;
};

export function normalizeHeaderSpringPreset(
  value: unknown,
): HeaderSpringPresetId {
  if (
    value === "ios-native" ||
    value === "snappy-pro" ||
    value === "silky-sheet"
  ) {
    return value;
  }
  return DEFAULT_HEADER_SPRING_PRESET;
}

export function getActiveHeaderSpringConfig(): SpringPhysicsConfig {
  if (typeof window === "undefined") {
    return HEADER_SPRING_PRESETS[DEFAULT_HEADER_SPRING_PRESET];
  }
  const winRecord = window as unknown as Record<string, unknown>;
  const override = winRecord.__GOVT_MOCK_SPRING_PRESET;
  if (override !== undefined) {
    return HEADER_SPRING_PRESETS[normalizeHeaderSpringPreset(override)];
  }
  try {
    const stored = window.localStorage.getItem(
      HEADER_SPRING_PRESET_STORAGE_KEY,
    );
    return HEADER_SPRING_PRESETS[normalizeHeaderSpringPreset(stored)];
  } catch {
    return HEADER_SPRING_PRESETS[DEFAULT_HEADER_SPRING_PRESET];
  }
}

export function setActiveHeaderSpringPreset(
  preset: HeaderSpringPresetId,
): SpringPhysicsConfig {
  const normalized = normalizeHeaderSpringPreset(preset);
  if (typeof window !== "undefined") {
    const winRecord = window as unknown as Record<string, unknown>;
    winRecord.__GOVT_MOCK_SPRING_PRESET = normalized;
    try {
      window.localStorage.setItem(HEADER_SPRING_PRESET_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
  return HEADER_SPRING_PRESETS[normalized];
}

/**
 * Semi-implicit Euler harmonic spring step with dt clamping and anti-overshoot
 * rest snapping to prevent subpixel jitter at rest.
 */
export function stepHarmonicSpring(
  current: { position: number; velocity: number },
  target: number,
  config: Pick<SpringPhysicsConfig, "stiffness" | "damping" | "mass">,
  dtSeconds: number,
): HarmonicSpringState {
  const clampedDt = Math.min(Math.max(dtSeconds, 0.001), 0.032);
  const substeps = clampedDt > 0.016 ? 2 : 1;
  const subDt = clampedDt / substeps;

  let pos = current.position;
  let vel = current.velocity;
  const mass = Math.max(0.1, config.mass);

  for (let i = 0; i < substeps; i += 1) {
    const displacement = pos - target;
    const springForce = -config.stiffness * displacement;
    const dampingForce = -config.damping * vel;
    const acceleration = (springForce + dampingForce) / mass;
    vel += acceleration * subDt;
    pos += vel * subDt;

    // Prevent micro-overshoot past rest bounds when arriving quickly.
    if (
      (target === 1 && pos > 1) ||
      (target === 0 && pos < 0)
    ) {
      pos = target;
      vel = 0;
      break;
    }
  }

  const remaining = Math.abs(target - pos);
  const speed = Math.abs(vel);
  if (remaining < 0.0012 && speed < 0.012) {
    return { position: target, velocity: 0, settled: true };
  }

  return { position: pos, velocity: vel, settled: false };
}

export const NAV_PILL_BASE_WIDTH = 100;

/**
 * Semi-implicit Euler harmonic spring step for pixel-space coordinates (e.g.
 * segmented nav pill X and width) with velocity continuity on rapid redirects.
 */
export function stepScalarHarmonicSpring(
  current: { position: number; velocity: number },
  target: number,
  config: Pick<SpringPhysicsConfig, "stiffness" | "damping" | "mass">,
  dtSeconds: number,
  settleTolerance = 0.14,
): HarmonicSpringState {
  const clampedDt = Math.min(Math.max(dtSeconds, 0.001), 0.032);
  const substeps = clampedDt > 0.016 ? 2 : 1;
  const subDt = clampedDt / substeps;

  let pos = current.position;
  let vel = current.velocity;
  const mass = Math.max(0.1, config.mass);

  for (let i = 0; i < substeps; i += 1) {
    const displacement = pos - target;
    const springForce = -config.stiffness * displacement;
    const dampingForce = -config.damping * vel;
    const acceleration = (springForce + dampingForce) / mass;
    vel += acceleration * subDt;
    pos += vel * subDt;
  }

  const remaining = Math.abs(target - pos);
  const speed = Math.abs(vel);
  if (remaining <= settleTolerance && speed <= settleTolerance * 10) {
    return { position: target, velocity: 0, settled: true };
  }

  return { position: pos, velocity: vel, settled: false };
}

export function computeNavPillTransform(
  x: number,
  y: number,
  width: number,
  baseWidth: number = NAV_PILL_BASE_WIDTH,
): string {
  const safeBase = Math.max(1, baseWidth);
  const clampedWidth = Math.max(12, width);
  const scaleX = clampedWidth / safeBase;
  const roundedX = Math.round(x * 100) / 100;
  const roundedY = Math.round(y * 100) / 100;
  return `translate3d(${roundedX}px, ${roundedY}px, 0) scaleX(${scaleX.toFixed(5)})`;
}

export function computeCounterScaledMorphTransforms(
  triggerBox: HeaderMorphBox,
  viewportWidth: number,
  viewportHeight: number,
  progress: number,
  mode: "open" | "close",
): HeaderMorphTransforms {
  const p = Math.max(0, Math.min(1, progress));
  const vw = Math.max(1, viewportWidth);
  const vh = Math.max(1, viewportHeight);
  const boxW = Math.max(24, Math.round(triggerBox.width));
  const boxH = Math.max(24, Math.round(triggerBox.height));

  const minScaleX = Math.max(0.04, Math.min(1, boxW / vw));
  const minScaleY = Math.max(0.04, Math.min(1, boxH / vh));

  const scaleX = minScaleX + (1 - minScaleX) * p;
  const scaleY = minScaleY + (1 - minScaleY) * p;
  const translateX = Math.round(triggerBox.left * (1 - p));
  const translateY = Math.round(triggerBox.top * (1 - p));

  const invScaleX = 1 / Math.max(0.04, scaleX);
  const invScaleY = 1 / Math.max(0.04, scaleY);

  // Keep opacity solid during opening handoff; ease out cleanly on close.
  const opacity = mode === "open" ? 1 : Math.max(0, Math.min(1, p * 1.15));

  return {
    outerTransform: `translate3d(${translateX}px, ${translateY}px, 0) scale(${scaleX.toFixed(5)}, ${scaleY.toFixed(5)})`,
    innerCounterTransform: `scale(${invScaleX.toFixed(5)}, ${invScaleY.toFixed(5)})`,
    opacity,
  };
}
