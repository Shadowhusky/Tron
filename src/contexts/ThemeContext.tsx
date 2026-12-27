import React, { createContext, useContext, useLayoutEffect, useEffect, useState } from "react";
import { STORAGE_KEYS } from "../constants/storage";
import { memory } from "../services/memory";
import { crossfade } from "../utils/crossfade";
import { useConfig } from "./ConfigContext";

type Theme = "dark" | "light" | "system" | "modern";
export type ResolvedTheme = "dark" | "light" | "modern";

interface ThemeContextType {
  theme: Theme;
  resolvedTheme: ResolvedTheme; // The actual visual theme after resolving "system"
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

/** Every colour changes together. Without this, whatever fades between its own colours would trail behind. */
function holdStill() {
  const rule = document.head.appendChild(Object.assign(document.createElement("style"), { textContent: "*, ::before, ::after { transition: none !important; }" }));
  return () => {
    // Asking for a style applies the new ones.
    void getComputedStyle(document.body).color;
    rule.remove();
  };
}

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within ThemeProvider");
  return context;
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { config, isLoaded, updateConfig } = useConfig();

  const [theme, setThemeState] = useState<Theme>(() => {
    // Read from localStorage for fast synchronous init (prevents flash)
    const stored = memory.get(STORAGE_KEYS.THEME);
    return (stored as Theme) || "dark";
  });

  // When file-based config arrives, sync from it (source of truth). Another tab can change it later.
  useLayoutEffect(() => {
    if (!isLoaded) return;
    if (config.theme && config.theme !== theme) {
      setThemeState(config.theme as Theme);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, config.theme]);

  const setTheme = (newTheme: Theme) =>
    crossfade(() => {
      setThemeState(newTheme);
      // localStorage = fast cache for next load; config = persistent source of truth
      memory.set(STORAGE_KEYS.THEME, newTheme);
      updateConfig({ theme: newTheme });
    });

  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => {
    // Synchronously resolve initial theme to prevent flash
    const stored = memory.get(STORAGE_KEYS.THEME) as Theme | null;
    const pref = stored || "dark";

    if (pref === "system") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    }
    if (pref === "modern") return "modern";
    return pref as ResolvedTheme;
  });

  useLayoutEffect(() => {
    const root = window.document.documentElement;
    const release = holdStill();
    root.classList.remove("light", "dark", "modern");

    let effective: ResolvedTheme;

    if (theme === "system") {
      const systemDark = window.matchMedia(
        "(prefers-color-scheme: dark)",
      ).matches;
      effective = systemDark ? "dark" : "light";
    } else if (theme === "modern") {
      effective = "modern";
      root.classList.add("modern");
    } else {
      effective = theme;
    }

    root.classList.add(effective === "modern" ? "dark" : effective);
    release();
    setResolvedTheme(effective);
    // Keep localStorage in sync as fast cache
    memory.set(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  // Listener for system theme changes if mode is 'system'
  useEffect(() => {
    if (theme !== "system") return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () =>
      crossfade(() => {
        const root = window.document.documentElement;
        const release = holdStill();
        root.classList.remove("light", "dark");
        const newResolved = mediaQuery.matches ? "dark" : "light";
        root.classList.add(newResolved);
        release();
        setResolvedTheme(newResolved);
      });

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [theme]);

  return (
    <ThemeContext.Provider
      value={{ theme, resolvedTheme, setTheme }}
    >
      {children}
    </ThemeContext.Provider>
  );
};
