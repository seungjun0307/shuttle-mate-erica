"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type ThemeMode = "light" | "dark";
export type ThemePreference = "system" | "light" | "dark";

interface ThemeContextValue {
  theme: ThemeMode;
  preference: ThemePreference;
  mounted: boolean;
  toggleTheme: () => void;
}

const THEME_STORAGE_KEY = "shuttle_mate_theme_v1";
const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyThemeClass(mode: ThemeMode) {
  const root = document.documentElement;
  if (mode === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference>("system");
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    const resolveAndApply = (pref: ThemePreference) => {
      const resolved: ThemeMode =
        pref === "system" ? (mediaQuery.matches ? "dark" : "light") : pref;
      setTheme(resolved);
      applyThemeClass(resolved);
    };

    let initialPref: ThemePreference = "system";
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light" || saved === "system") {
        initialPref = saved;
      }
    } catch {
      // 무시
    }
    setPreference(initialPref);
    resolveAndApply(initialPref);
    setMounted(true);

    const handleSystemChange = (e: MediaQueryListEvent) => {
      let currentPref: ThemePreference = "system";
      try {
        const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (saved === "dark" || saved === "light" || saved === "system") {
          currentPref = saved;
        }
      } catch {
        // 무시
      }
      if (currentPref !== "system") return;
      const next: ThemeMode = e.matches ? "dark" : "light";
      setTheme(next);
      applyThemeClass(next);
    };

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleSystemChange);
      return () => mediaQuery.removeEventListener("change", handleSystemChange);
    }
    mediaQuery.addListener(handleSystemChange);
    return () => mediaQuery.removeListener(handleSystemChange);
  }, []);

  const toggleTheme = useCallback(() => {
    setPreference((prev) => {
      const nextPref: ThemePreference =
        prev === "system" ? "dark" : prev === "dark" ? "light" : "system";
      const prefersDark = window.matchMedia(
        "(prefers-color-scheme: dark)"
      ).matches;
      const resolved: ThemeMode =
        nextPref === "system" ? (prefersDark ? "dark" : "light") : nextPref;
      setTheme(resolved);
      applyThemeClass(resolved);
      try {
        if (nextPref === "system") {
          window.localStorage.removeItem(THEME_STORAGE_KEY);
        } else {
          window.localStorage.setItem(THEME_STORAGE_KEY, nextPref);
        }
      } catch {
        // 무시
      }
      return nextPref;
    });
  }, []);

  return (
    <ThemeContext.Provider
      value={{ theme, preference, mounted, toggleTheme }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme은 ThemeProvider 내부에서만 사용할 수 있습니다.");
  }
  return ctx;
}
