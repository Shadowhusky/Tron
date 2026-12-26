import { loadAgain } from "./page";

/** The one that this browser has loaded the page again for. */
const RENEWED = "tron_renewed";

let newer: string | null = null;
const watchers = new Set<() => void>();
const own = () => document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? "";

/** The server says which program its pages run. After an update of Tron one that was open before still has the old one. */
export function hearProgram(program?: string) {
  let last: string | null = null;
  try {
    last = sessionStorage.getItem(RENEWED);
  } catch { /* some browsers keep nothing for a page */ }
  // Whoever gets the old one again would load it for ever.
  newer = program && program !== last && !own().includes(program) ? program : null;
  watchers.forEach((watch) => watch());
}

export const isOutdated = () => newer !== null;
export function watchProgram(watch: () => void) {
  watchers.add(watch);
  return () => void watchers.delete(watch);
}

/** Loads the page of the new version. */
export function renew() {
  try {
    sessionStorage.setItem(RENEWED, newer ?? "");
  } catch {
    return;
  }
  loadAgain();
}
