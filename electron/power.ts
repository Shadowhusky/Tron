import { EventEmitter } from "events";
import { BrowserWindow, net, powerMonitor } from "electron";
import files from "../shared/files.cjs";

/** "sleep" just before this computer sleeps, "wake" when it is back and has a network again. */
export const power = new EventEmitter();

let woke = 0;
let offline: ReturnType<typeof setInterval> | undefined;

function awake() {
  clearInterval(offline);
  offline = undefined;
  woke = Date.now();
  power.emit("wake");
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send("power.wake");
}

/** Resuming and unlocking the screen come close together, and each connection is checked once. */
function wake() {
  if (offline || Date.now() - woke < 10_000) return;
  // Without a network yet, every connection would look lost.
  if (net.isOnline()) awake();
  else offline = setInterval(() => net.isOnline() && awake(), 1000);
}

export function watchPower() {
  powerMonitor.on("suspend", () => {
    files.flushAll();
    power.emit("sleep");
  });
  powerMonitor.on("resume", wake);
  powerMonitor.on("unlock-screen", wake);
}
