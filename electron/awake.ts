import { powerMonitor, powerSaveBlocker, type BrowserWindow } from "electron";
import { onSettings, type Data } from "./ipc/config";

/** Whoever was called to their phone, or has put it away for a moment, finds the computer awake for so long. */
const LINGERS_MS = 30 * 60_000;

/** What goes on here without anybody at the computer. `served`: devices can come. `waits`: an agent goes on by itself soon. */
const now = { works: false, asks: false, served: false, waits: false };
let wanted = { forAgents: true, forDevices: false };
let workedAt = -Infinity;
let lookedAt = -Infinity;
let blocker: number | undefined;
let later: ReturnType<typeof setTimeout> | undefined;
let window: () => BrowserWindow | null = () => null;

function settle() {
  const left = (since: number) => since + LINGERS_MS - Date.now();
  const works = (now.works || now.waits) && wanted.forAgents;
  const lingers = Math.max(left(lookedAt), now.served && wanted.forAgents ? left(workedAt) : 0);
  clearTimeout(later);
  if (lingers > 0) later = setTimeout(settle, lingers);
  const always = now.served && wanted.forDevices && !powerMonitor.isOnBatteryPower();
  if (works || lingers > 0 || always) {
    blocker ??= powerSaveBlocker.start("prevent-app-suspension");
  } else if (blocker !== undefined) {
    powerSaveBlocker.stop(blocker);
    blocker = undefined;
  }

  // A window that nobody can see gets its timers once a second, and after five minutes once a minute.
  const win = window();
  const page = win && !win.isDestroyed() ? win.webContents : null;
  const isSlowed = !now.works && !now.asks && left(lookedAt) <= 0;
  if (page && page.backgroundThrottling !== isSlowed) page.backgroundThrottling = isSlowed;
}

/** While an agent works, the computer does not fall asleep and the page keeps its pace. */
export function goesOn(news: Partial<typeof now>) {
  if (now.works) workedAt = Date.now();
  Object.assign(now, news);
  settle();
}

/** The same while somebody uses it from another device. Called with everything that comes from there. */
export function deviceLooks() {
  if (Date.now() - lookedAt < 10_000) return;
  lookedAt = Date.now();
  settle();
}

export function stayAwake(of: typeof window) {
  window = of;
  onSettings((settings: Data) => {
    const { aiBehavior, webServer } = settings as { aiBehavior?: { staysAwake?: boolean }; webServer?: { staysAwake?: boolean } };
    wanted = { forAgents: aiBehavior?.staysAwake !== false, forDevices: webServer?.staysAwake === true };
    settle();
  });
  powerMonitor.on("on-ac", settle);
  powerMonitor.on("on-battery", settle);
}
