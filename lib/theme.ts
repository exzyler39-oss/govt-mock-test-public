export type ThemePreference = "light" | "dark-purple" | "pure-black";
export type ThemeValue = ThemePreference | "dark";

export const DEFAULT_THEME: ThemePreference = "light";
export const THEME_STORAGE_KEY = "govt-mock-test-theme";
export const LEGACY_THEME_STORAGE_KEY = "govt-mock-theme";

export const THEME_OPTIONS: ReadonlyArray<{
  id: ThemePreference;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: "light",
    label: "BRIGHT",
    shortLabel: "BRIGHT",
    description: "Clean & Light Experience",
  },
  {
    id: "dark-purple",
    label: "NEXORA",
    shortLabel: "NEXORA",
    description: "Futuristic Gaming Experience",
  },
  {
    id: "pure-black",
    label: "OBSIDIAN",
    shortLabel: "OBSIDIAN",
    description: "Pure Black Experience",
  },
];

export function isRecognizedTheme(value: string | null | undefined): boolean {
  return (
    value === "light" ||
    value === "dark-purple" ||
    value === "pure-black" ||
    value === "dark"
  );
}

export function normalizeThemePreference(
  value: string | null | undefined,
): ThemePreference {
  if (value === "light") return "light";
  if (value === "pure-black") return "pure-black";
  if (value === "dark-purple" || value === "dark") return "dark-purple";
  return DEFAULT_THEME;
}

export function isDarkTheme(theme: ThemeValue | null | undefined): boolean {
  return normalizeThemePreference(theme) !== "light";
}

export function resolveStoredTheme(storage?: Pick<Storage, "getItem"> | null): ThemePreference {
  if (!storage) return DEFAULT_THEME;
  try {
    const primary = storage.getItem(THEME_STORAGE_KEY);
    if (isRecognizedTheme(primary)) {
      return normalizeThemePreference(primary);
    }
    const legacy = storage.getItem(LEGACY_THEME_STORAGE_KEY);
    if (isRecognizedTheme(legacy)) {
      return normalizeThemePreference(legacy);
    }
    return DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function getNextCycledTheme(current: ThemeValue): ThemePreference {
  const normalized = normalizeThemePreference(current);
  const index = THEME_OPTIONS.findIndex((item) => item.id === normalized);
  return THEME_OPTIONS[(index + 1) % THEME_OPTIONS.length].id;
}
