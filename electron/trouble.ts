import { app, dialog } from "electron";
import fs from "fs";
import path from "path";

const MOST = 200_000;

/** Writes what went wrong to `logs/trouble.log`, so a report can say more than "it crashed". */
export function noteTrouble(what: string, error?: unknown) {
  const text = `${new Date().toISOString()} ${app.getVersion()} ${what}${error ? `: ${(error as Error)?.stack ?? error}` : ""}\n`;
  console.error(`[Tron] ${text.trimEnd()}`);
  try {
    const file = path.join(app.getPath("userData"), "logs", "trouble.log");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : "";
    fs.writeFileSync(file, (before + text).slice(-MOST), { encoding: "utf-8", mode: 0o600 });
  } catch { /* a full disk must not make it worse */ }
}

/** Every window and SSH session depends on this process, so one bad socket or file must not end it. Before there is a window, it does. */
export function watchForTrouble(started: () => boolean) {
  // Whoever started Tron may be gone. Then each line it prints fails, and the line that says so fails too, without end.
  for (const out of [process.stdout, process.stderr]) out.on("error", () => {});
  process.on("uncaughtException", (error) => {
    noteTrouble("uncaught", error);
    if (started()) return;
    dialog.showErrorBox("Tron could not start", String(error?.message ?? error));
    app.exit(1);
  });
  process.on("unhandledRejection", (reason) => noteTrouble("unhandled", reason));
}
