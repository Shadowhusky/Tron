import { app, dialog, type BrowserWindow } from "electron";
import { noteTrouble } from "./trouble";

/** More often than this within a minute, and loading the page again does not help. */
const TRIES = 3;

/** The shells run outside the page. When it crashes or hangs, a new page finds them as they were. */
export function keepAlive(win: BrowserWindow, closing: () => boolean) {
  const page = win.webContents;
  const crashes: number[] = [];

  page.on("render-process-gone", async (_event, { reason, exitCode }) => {
    if (reason === "clean-exit" || closing() || win.isDestroyed()) return;
    noteTrouble(`page gone, ${reason} ${exitCode}`);
    crashes.push(Date.now());
    if (crashes.filter((at) => Date.now() - at < 60_000).length > TRIES) {
      const { response } = await dialog.showMessageBox(win, {
        type: "warning",
        message: "Tron’s window keeps crashing",
        detail: "Your shells are still running. Quitting ends them, their output is saved.",
        buttons: ["Try again", "Quit"],
        defaultId: 0,
        cancelId: 0,
      });
      if (response === 1) return app.exit(1);
      crashes.length = 0;
    }
    // Not within this event: Electron 40 aborts the whole process when a page loads before the old one is cleared away.
    setTimeout(() => !win.isDestroyed() && page.reload(), 100);
  });

  let asking: AbortController | undefined;
  win.on("unresponsive", async () => {
    if (asking) return;
    asking = new AbortController();
    noteTrouble("page hangs");
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      message: "Tron’s window does not respond",
      detail: "Loading it again keeps your shells running.",
      buttons: ["Load again", "Wait"],
      defaultId: 0,
      cancelId: 1,
      signal: asking.signal,
    });
    const still = !asking.signal.aborted;
    asking = undefined;
    if (still && response === 0 && !win.isDestroyed()) page.forcefullyCrashRenderer();
  });
  win.on("responsive", () => asking?.abort());

  // The page holds back its own reload while something would get lost. Closing has been decided by then.
  page.on("will-prevent-unload", (event) => {
    if (closing()) return event.preventDefault();
    const reload = dialog.showMessageBoxSync(win, {
      type: "question",
      message: "Reload Tron?",
      detail: "Shells keep running. An agent that is working stops, and changes in files that are not saved are lost.",
      buttons: ["Reload", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (reload === 0) event.preventDefault();
  });
}
