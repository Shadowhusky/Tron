import type { ITerminalOptions, ITheme } from "@xterm/xterm";

/** The background matches --bg, so a resize never flashes another colour. */
const DARK: ITheme = {
  background: "#17181b",
  foreground: "#dfe2e6",
  cursor: "#eceef0",
  cursorAccent: "#17181b",
  selectionBackground: "#ffffff30",
  selectionInactiveBackground: "#ffffff1c",
  scrollbarSliderBackground: "#ffffff22",
  scrollbarSliderHoverBackground: "#ffffff3a",
  scrollbarSliderActiveBackground: "#ffffff4a",
  overviewRulerBorder: "#00000000",
  black: "#3a3d42",
  red: "#f2777a",
  green: "#5cc98b",
  yellow: "#d9b45b",
  blue: "#6ea8fe",
  magenta: "#e58fc0",
  cyan: "#58c4c9",
  white: "#d5d8dc",
  brightBlack: "#7d838b",
  brightRed: "#ff9a9c",
  brightGreen: "#83dfa9",
  brightYellow: "#eccb7d",
  brightBlue: "#98c2ff",
  brightMagenta: "#f4b1d5",
  brightCyan: "#86dde0",
  brightWhite: "#ffffff",
};

const LIGHT: ITheme = {
  background: "#ffffff",
  foreground: "#24282c",
  cursor: "#14171a",
  cursorAccent: "#ffffff",
  selectionBackground: "#14171a26",
  selectionInactiveBackground: "#14171a16",
  scrollbarSliderBackground: "#14171a24",
  scrollbarSliderHoverBackground: "#14171a3c",
  scrollbarSliderActiveBackground: "#14171a50",
  overviewRulerBorder: "#00000000",
  black: "#17181b",
  red: "#c4302f",
  green: "#16794a",
  yellow: "#8a6100",
  blue: "#1f62c9",
  magenta: "#b03a80",
  cyan: "#0f7480",
  white: "#5b6168",
  brightBlack: "#7a8088",
  brightRed: "#d94a45",
  brightGreen: "#1f9160",
  brightYellow: "#a47708",
  brightBlue: "#3b7ce0",
  brightMagenta: "#c9559a",
  brightCyan: "#1b8c99",
  brightWhite: "#3a3f45",
};

export const FAILURE_TICK = "#e5544f";

/** What is found stays readable. xterm takes no transparent colours here. */
export const findColours = (theme: string) => ({
  matchBackground: theme === "light" ? "#d9dfe7" : "#3e454f",
  activeMatchBackground: theme === "light" ? "#94befc" : "#3762a1",
  matchOverviewRuler: "#8d9fb6",
  activeMatchColorOverviewRuler: "#4c93fa",
});

/**
 * Most programs pick their colours for a dark background. On white they need help to stay readable. While somebody is
 * `finding`, the match they are at is selected, and the selection is what is seen of it.
 */
export function terminalColours(theme: string, finding = false): Pick<ITerminalOptions, "theme" | "minimumContrastRatio"> {
  const light = theme === "light";
  const colours = light ? LIGHT : DARK;
  return {
    theme: finding ? { ...colours, selectionInactiveBackground: findColours(theme).activeMatchBackground } : colours,
    minimumContrastRatio: light ? 4.5 : 1,
  };
}
