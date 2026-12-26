import { formatHotkey } from "../../hooks/useHotkey";

export interface Shortcut {
  id: string;
  label: string;
  /** Browsers do this themselves, so the keys work in the desktop app alone. */
  desktop?: boolean;
  /** It has no keys until somebody chooses some, and may lose them again. */
  optional?: boolean;
}

export const SHORTCUT_GROUPS: { name: string; shortcuts: Shortcut[] }[] = [
  {
    name: "Sessions and panes",
    shortcuts: [
      { id: "newTab", label: "New session" },
      { id: "tabSearch", label: "Find a session" },
      { id: "overview", label: "See every session" },
      { id: "nextCalling", label: "Go to the session that waits for you" },
      { id: "tabWheel", label: "Flip through sessions" },
      { id: "splitHorizontal", label: "Split to the right", desktop: true },
      { id: "splitVertical", label: "Split downwards", desktop: true },
      { id: "splitWith", label: "Split with another machine" },
      { id: "pointAt", label: "Point at something in a web page", desktop: true },
      { id: "maximizePane", label: "Fill the window with one pane" },
      { id: "focusPaneLeft", label: "Go to the pane on the left" },
      { id: "focusPaneRight", label: "Go to the pane on the right" },
      { id: "focusPaneUp", label: "Go to the pane above" },
      { id: "focusPaneDown", label: "Go to the pane below" },
      { id: "closeTab", label: "Close this pane", desktop: true },
      { id: "bringBack", label: "Bring back what was closed last", desktop: true },
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: `switchTab${n}`, label: `Go to session ${n}` })),
      { id: "switchTabLast", label: "Go to the last session" },
    ],
  },
  {
    name: "Agent",
    shortcuts: [
      { id: "forceAgent", label: "Ask the agent" },
      { id: "forceCommand", label: "Run as a command" },
      { id: "cycleMode", label: "Change what the key does" },
      { id: "toggleOverlay", label: "Show or hide the agent" },
      { id: "stopAgent", label: "Stop the agent" },
      { id: "clearAgent", label: "Clear the conversation" },
    ],
  },
  {
    name: "Terminal",
    shortcuts: [
      { id: "find", label: "Find in this session" },
      { id: "clearTerminal", label: "Clear the terminal" },
      { id: "jumpPrevCommand", label: "Go to the previous command" },
      { id: "jumpNextCommand", label: "Go to the next command" },
      { id: "goToBox", label: "Go to the box, or back to the terminal" },
      { id: "togglePanelChrome", label: "Put the box away, or bring it back for good" },
    ],
  },
  {
    name: "Tron",
    shortcuts: [
      { id: "summon", label: "Show or hide Tron from any app", desktop: true, optional: true },
      { id: "commandPalette", label: "Find anything" },
      { id: "openSettings", label: "Open or close settings" },
      { id: "toggleSidebar", label: "Show or hide the sidebar" },
      { id: "bigger", label: "Make everything bigger", desktop: true },
      { id: "smaller", label: "Make everything smaller", desktop: true },
      { id: "normalSize", label: "Back to the normal size", desktop: true },
    ],
  },
];

const ALL = SHORTCUT_GROUPS.flatMap((g) => g.shortcuts);

/** The other action that already answers to these keys. */
export const clashOf = (id: string, combo: string, hotkeys: Record<string, string>): Shortcut | undefined =>
  ALL.find((other) => combo && other.id !== id && hotkeys[other.id] === combo);

const MODIFIERS = /\b(?:meta|ctrl|alt)\+/;
/** Why these keys cannot be a shortcut, if they cannot. */
export function unusable(combo: string): string {
  const key = combo.split("+").pop()!;
  if (key === "dead" || key === "unidentified" || key === "process") return "Tron cannot read this key. Try another one.";
  if (!MODIFIERS.test(combo) && !/^f\d+$/.test(key)) return "Hold another key with it, or you could not type it any more.";
  return "";
}

/** Keys a browser tab never gets to see. An installed app in its own window does. */
export function keptByBrowser(combo: string, mac: boolean): boolean {
  return new RegExp(`^(${mac ? "meta" : "ctrl"}\\+(shift\\+)?[ntw]|ctrl\\+(shift\\+)?tab)$`).test(combo);
}

const SPOKEN: [RegExp, string][] = [
  [/meta/, "cmd command"],
  [/ctrl/, "control"],
  [/alt/, "option"],
];

/** Finds an action by words of its name or by its keys, as symbols or spelled out. */
export function matchesQuery({ label }: Shortcut, combo: string, query: string): boolean {
  const spoken = SPOKEN.filter(([key]) => key.test(combo)).map(([, names]) => names);
  const words = [label, combo.replaceAll("+", " "), ...spoken].join(" ").toLowerCase().split(" ");
  const keys = formatHotkey(combo).toLowerCase();
  return query
    .toLowerCase()
    .split(/[\s+]+/)
    .every((part) => keys.includes(part) || words.some((word) => word.startsWith(part)));
}
