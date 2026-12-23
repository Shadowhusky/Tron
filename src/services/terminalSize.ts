import { STORAGE_KEYS } from "../constants/storage";

const UNKNOWN = { cols: 80, rows: 30 };

/** The size of the last terminal that filled its tab. A shell that starts with it need not learn another one while it starts. */
export function usualSize(): { cols: number; rows: number } {
  try {
    const { cols, rows } = JSON.parse(localStorage.getItem(STORAGE_KEYS.TERMINAL_SIZE) ?? "null");
    return cols > 9 && rows > 2 && cols < 1000 && rows < 1000 ? { cols, rows } : UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

/** `terminal` is any element inside its pane. A split or an open conversation makes it narrower than usual, and without the box it is higher. */
export function noteSize(terminal: Element, cols: number, rows: number) {
  const tab = terminal.closest(".workspace-tab");
  const pane = terminal.closest(".pane-slot");
  if (!tab || !pane || pane.clientWidth < tab.clientWidth || pane.clientHeight < tab.clientHeight || pane.querySelector("[data-open], [data-lent]")) return;
  try {
    localStorage.setItem(STORAGE_KEYS.TERMINAL_SIZE, JSON.stringify({ cols, rows }));
  } catch { /* it is only a guess */ }
}
