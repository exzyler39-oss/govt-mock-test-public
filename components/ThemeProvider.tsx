"use client";

import {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  DEFAULT_THEME,
  LEGACY_THEME_STORAGE_KEY,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  getNextCycledTheme,
  isDarkTheme,
  normalizeThemePreference,
  resolveStoredTheme,
  type ThemePreference,
  type ThemeValue,
} from "@/lib/theme";

export {
  DEFAULT_THEME,
  LEGACY_THEME_STORAGE_KEY,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  isDarkTheme,
  normalizeThemePreference,
  type ThemePreference,
  type ThemeValue,
};

const THEME_CHANGE_EVENT = "govt-mock-theme-change";
const THEME_TRANSITION_DURATION_MS = 340;
let themeTransitionTimeoutId: number | null = null;

type ThemeContextType = {
  theme: ThemeValue;
  resolvedTheme: ThemePreference;
  isDark: boolean;
  setTheme: (theme: ThemeValue) => void;
  toggleTheme: () => void;
  cycleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function getThemeSnapshot(): ThemePreference {
  if (typeof window === "undefined") return DEFAULT_THEME;
  try {
    return resolveStoredTheme(window.localStorage);
  } catch {
    return DEFAULT_THEME;
  }
}

function getServerThemeSnapshot(): ThemePreference {
  return DEFAULT_THEME;
}

function applyTheme(theme: ThemeValue, animateTransition = false) {
  const resolved = normalizeThemePreference(theme);
  const root = document.documentElement;
  const dark = resolved !== "light";

  if (animateTransition) {
    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reducedMotion) {
      if (themeTransitionTimeoutId !== null) {
        window.clearTimeout(themeTransitionTimeoutId);
      }
      root.classList.add("theme-transitioning");
      themeTransitionTimeoutId = window.setTimeout(() => {
        root.classList.remove("theme-transitioning");
        themeTransitionTimeoutId = null;
      }, THEME_TRANSITION_DURATION_MS);
    }
  }

  root.classList.toggle("dark", dark);
  root.dataset.theme = resolved;
  root.style.colorScheme = dark ? "dark" : "light";
}

function subscribeToTheme(onChange: () => void) {
  const handleChange = () => {
    applyTheme(getThemeSnapshot());
    onChange();
  };
  window.addEventListener("storage", handleChange);
  window.addEventListener(THEME_CHANGE_EVENT, handleChange);
  return () => {
    window.removeEventListener("storage", handleChange);
    window.removeEventListener(THEME_CHANGE_EVENT, handleChange);
  };
}

function persistTheme(theme: ThemeValue) {
  const resolved = normalizeThemePreference(theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, resolved);
    window.localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
  } catch (error) {
    console.error("Unable to save the theme preference:", error);
  }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const resolvedTheme = useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    getServerThemeSnapshot,
  );

  useEffect(() => {
    const root = document.documentElement;
    const expectedDark = resolvedTheme !== "light";
    if (
      root.dataset.theme !== resolvedTheme ||
      root.classList.contains("dark") !== expectedDark
    ) {
      applyTheme(resolvedTheme);
    }
  });

  function setTheme(nextTheme: ThemeValue) {
    const normalized = normalizeThemePreference(nextTheme);
    applyTheme(normalized, normalized !== resolvedTheme);
    persistTheme(normalized);
  }

  function toggleTheme() {
    setTheme(resolvedTheme === "light" ? "dark-purple" : "light");
  }

  function cycleTheme() {
    setTheme(getNextCycledTheme(resolvedTheme));
  }

  return (
    <ThemeContext.Provider
      value={{
        theme: resolvedTheme,
        resolvedTheme,
        isDark: resolvedTheme !== "light",
        setTheme,
        toggleTheme,
        cycleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);

  if (!context) {
    throw new Error("useTheme must be used inside ThemeProvider");
  }

  return context;
}
