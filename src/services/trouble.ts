import { isElectronApp } from "../utils/platform";

/** Writes what went wrong in the page into the app's trouble log, since a packaged page has no console. */
export function noteTrouble(what: string, error: unknown, where?: string | null) {
  if (!isElectronApp()) return;
  const text = `${what}: ${(error as Error)?.stack ?? String(error)}${where ? `\n${where.trim()}` : ""}`;
  window.electron?.ipcRenderer?.send("trouble.note", text.slice(0, 8000));
}
