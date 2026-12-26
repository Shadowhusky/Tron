import type { HotkeyMap } from "../types";

export const hasCommandKey = /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? "");

const MAC: HotkeyMap = {
  summon: "",
  newTab: "meta+t",
  closeTab: "meta+w",
  bringBack: "meta+shift+t",
  splitHorizontal: "meta+d",
  splitVertical: "meta+shift+d",
  splitWith: "meta+shift+s",
  commandPalette: "meta+p",
  focusPaneLeft: "meta+alt+arrowleft",
  focusPaneRight: "meta+alt+arrowright",
  focusPaneUp: "meta+alt+arrowup",
  focusPaneDown: "meta+alt+arrowdown",
  openSettings: "meta+,",
  toggleOverlay: "meta+.",
  stopAgent: "ctrl+c",
  goToBox: "meta+l",
  clearTerminal: "meta+k",
  find: "meta+f",
  clearAgent: "meta+shift+k",
  cycleMode: "ctrl+shift+m",
  forceAgent: "meta+enter",
  forceCommand: "meta+shift+enter",
  switchTab1: "meta+1",
  switchTab2: "meta+2",
  switchTab3: "meta+3",
  switchTab4: "meta+4",
  switchTab5: "meta+5",
  switchTab6: "meta+6",
  switchTab7: "meta+7",
  switchTab8: "meta+8",
  switchTab9: "meta+9",
  switchTabLast: "meta+0",
  tabSearch: "meta+shift+p",
  tabWheel: "ctrl+tab",
  togglePanelChrome: "meta+shift+h",
  jumpPrevCommand: "meta+arrowup",
  jumpNextCommand: "meta+arrowdown",
  maximizePane: "meta+shift+m",
  toggleSidebar: "meta+shift+b",
  bigger: "meta+=",
  smaller: "meta+-",
  normalSize: "meta+alt+0",
  overview: "meta+shift+o",
  nextCalling: "meta+shift+u",
  pointAt: "meta+shift+c",
};

/** Plain Ctrl belongs to the shell, so letters take Shift with it, as in other terminals. */
const ELSEWHERE: HotkeyMap = {
  summon: "",
  newTab: "ctrl+shift+t",
  closeTab: "ctrl+shift+w",
  bringBack: "ctrl+shift+z",
  splitHorizontal: "ctrl+shift+d",
  splitVertical: "ctrl+shift+e",
  splitWith: "ctrl+shift+s",
  commandPalette: "ctrl+shift+p",
  focusPaneLeft: "alt+shift+arrowleft",
  focusPaneRight: "alt+shift+arrowright",
  focusPaneUp: "alt+shift+arrowup",
  focusPaneDown: "alt+shift+arrowdown",
  openSettings: "ctrl+,",
  toggleOverlay: "ctrl+.",
  stopAgent: "ctrl+c",
  goToBox: "ctrl+shift+l",
  clearTerminal: "ctrl+shift+k",
  find: "ctrl+shift+f",
  clearAgent: "ctrl+alt+k",
  cycleMode: "ctrl+shift+m",
  forceAgent: "ctrl+enter",
  forceCommand: "ctrl+shift+enter",
  switchTab1: "alt+1",
  switchTab2: "alt+2",
  switchTab3: "alt+3",
  switchTab4: "alt+4",
  switchTab5: "alt+5",
  switchTab6: "alt+6",
  switchTab7: "alt+7",
  switchTab8: "alt+8",
  switchTab9: "alt+9",
  switchTabLast: "alt+0",
  tabSearch: "ctrl+shift+g",
  tabWheel: "ctrl+tab",
  togglePanelChrome: "ctrl+shift+h",
  jumpPrevCommand: "ctrl+shift+arrowup",
  jumpNextCommand: "ctrl+shift+arrowdown",
  maximizePane: "ctrl+shift+x",
  toggleSidebar: "ctrl+shift+b",
  bigger: "ctrl+=",
  smaller: "ctrl+-",
  normalSize: "ctrl+0",
  overview: "ctrl+shift+o",
  // On Linux Ctrl+Shift+U begins a character by its number.
  nextCalling: "alt+shift+u",
  // Ctrl+Shift+C copies in every terminal.
  pointAt: "alt+shift+c",
};

export const defaultsFor = (command: boolean): HotkeyMap => (command ? MAC : ELSEWHERE);
export const DEFAULT_HOTKEYS = defaultsFor(hasCommandKey);

/**
 * Fills in what is missing. Keys saved as they were on a Mac become the ones for this keyboard. What is new in a version
 * gets no keys that somebody has given to something else.
 */
export function withDefaults(saved: Partial<HotkeyMap> = {}, command = hasCommandKey): HotkeyMap {
  const chosen = Object.fromEntries(Object.entries(saved).filter(([id, combo]) => command || combo !== MAC[id]));
  const taken = new Set(Object.values(chosen));
  const free = Object.entries(defaultsFor(command)).map(([id, combo]) => [id, taken.has(combo) ? "" : combo]);
  return { ...Object.fromEntries(free), ...chosen } as HotkeyMap;
}
