import { useEffect } from "react";
import { useConfig } from "../contexts/ConfigContext";

/**
 * Parse a hotkey combo string like "meta+k" or "ctrl+shift+c" into
 * modifier flags + the base key.
 */
function parseCombo(combo: string): {
  meta: boolean;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
} {
  const parts = combo.toLowerCase().split("+");
  const key = parts[parts.length - 1];
  return {
    meta: parts.includes("meta") || parts.includes("cmd"),
    ctrl: parts.includes("ctrl"),
    shift: parts.includes("shift"),
    alt: parts.includes("alt") || parts.includes("opt"),
    key,
  };
}

/** Space and plus cannot stand for themselves in a combo that is joined with a plus. */
const keyOf = (key: string) => ({ " ": "space", "+": "plus" })[key] ?? key.toLowerCase();

let paused = false;

/** While somebody records a shortcut, its keys do nothing else. Returns the way back. */
export function pauseHotkeys() {
  paused = true;
  return () => {
    paused = false;
  };
}

/**
 * Returns true if the keyboard event matches the parsed combo.
 */
function matchesCombo(
  e: KeyboardEvent,
  combo: ReturnType<typeof parseCombo>,
): boolean {
  if (paused) return false;
  if (combo.meta !== e.metaKey) return false;
  if (combo.ctrl !== e.ctrlKey) return false;
  if (combo.shift !== e.shiftKey) return false;
  if (combo.alt !== e.altKey) return false;

  return keyOf(e.key) === combo.key;
}

/**
 * Register a global keydown listener for a named hotkey action.
 * The hotkey binding is read from ConfigContext.
 */
export function useHotkey(
  action: string,
  callback: () => void,
  deps: unknown[] = [],
) {
  const { hotkeys } = useConfig();
  const comboStr = hotkeys[action];

  useEffect(() => {
    if (!comboStr) return;
    const combo = parseCombo(comboStr);

    const handler = (e: KeyboardEvent) => {
      if (matchesCombo(e, combo)) {
        e.preventDefault();
        callback();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comboStr, ...deps]);
}

/**
 * Returns the parsed hotkey binding for a given action (for use in
 * component-level key handlers like SmartInput).
 */
export function useHotkeyBinding(action: string) {
  const { hotkeys } = useConfig();
  const comboStr = hotkeys[action];
  if (!comboStr) return null;
  return parseCombo(comboStr);
}

/**
 * Check if a React keyboard event matches a hotkey action binding.
 */
export function matchesHotkey(
  e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; key: string },
  comboStr: string | undefined,
): boolean {
  return !!comboStr && matchesCombo(e as KeyboardEvent, parseCombo(comboStr));
}

/** What is printed on each key of a combo: "ctrl+shift+c" → ["⌃", "⇧", "C"]. */
export function keyNames(combo: string): string[] {
  const isMac = navigator.platform.toUpperCase().includes("MAC");
  return combo
    .split("+")
    .map((part) => {
      const p = part.toLowerCase();
      if (p === "meta" || p === "cmd") return isMac ? "⌘" : "Win";
      if (p === "ctrl") return isMac ? "⌃" : "Ctrl";
      if (p === "shift") return "⇧";
      if (p === "alt" || p === "opt") return isMac ? "⌥" : "Alt";
      if (p === "enter") return "↵";
      if (p === "escape") return "Esc";
      if (p === "tab") return "Tab";
      if (p === "arrowup") return "↑";
      if (p === "arrowdown") return "↓";
      if (p === "arrowleft") return "←";
      if (p === "arrowright") return "→";
      if (p === "plus") return "+";
      if (p.length > 1 && !/^f\d+$/.test(p)) return p[0].toUpperCase() + p.slice(1);
      return p.toUpperCase();
    });
}

/**
 * Format a hotkey combo string for display.
 * e.g. "meta+k" → "⌘K", "ctrl+shift+c" → "⌃⇧C"
 */
export const formatHotkey = (combo: string): string => keyNames(combo).join("");

/**
 * Convert a raw KeyboardEvent into a combo string for recording.
 * Returns null if only modifier keys are pressed.
 */
export function eventToCombo(e: KeyboardEvent): string | null {
  const modOnly = ["Meta", "Control", "Shift", "Alt"].includes(e.key);
  if (modOnly) return null;

  const parts: string[] = [];
  if (e.metaKey) parts.push("meta");
  if (e.ctrlKey) parts.push("ctrl");
  if (e.shiftKey) parts.push("shift");
  if (e.altKey) parts.push("alt");

  parts.push(keyOf(e.key));

  return parts.join("+");
}
