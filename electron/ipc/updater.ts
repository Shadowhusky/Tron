import { app, autoUpdater as squirrel, ipcMain, powerMonitor, type BrowserWindow } from "electron";
import type { AppUpdater, UpdateInfo } from "electron-updater";

interface UpdateState {
  status: "idle" | "checking" | "available" | "downloading" | "downloaded" | "installing" | "not-available" | "error";
  updateInfo: { version: string; releaseNotes: string } | null;
  downloadProgress: { percent: number; bytesPerSecond: number; transferred: number; total: number } | null;
  /** What it was doing when something went wrong. */
  failed: "checking" | "downloading" | "installing" | null;
  lastError: string | null;
}

const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
/** Whoever has not touched the computer for so long is not in the middle of a word. */
const FREE_S = 30;
/** Longer than this no installer needs to take over. */
const QUIT_AT_LATEST_MS = 30_000;

let state: UpdateState = { status: "idle", updateInfo: null, downloadProgress: null, failed: null, lastError: null };
let mainWindow: () => BrowserWindow | null = () => null;
/** Nobody asked for the check that is on its way, so only its result matters. */
let unasked = false;
let quitting: ReturnType<typeof setTimeout> | undefined;

function set(change: Partial<UpdateState>) {
  state = { ...state, ...change };
  const win = mainWindow();
  if (win && !win.isDestroyed()) win.webContents.send("updater.status", state);
}

/** The notes come in the file that tells of the update, see build/release-notes.md. GitHub refuses who asks for them too often. */
const about = ({ version, releaseNotes }: UpdateInfo) => ({ version, releaseNotes: typeof releaseNotes === "string" ? releaseNotes : "" });

function wire(updater: AppUpdater) {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.on("checking-for-update", () => {
    if (!unasked) set({ status: "checking", downloadProgress: null, failed: null, lastError: null });
  });
  updater.on("update-not-available", () => set({ status: "not-available" }));
  updater.on("update-available", (info) => set({ status: "available", updateInfo: about(info) }));
  updater.on("download-progress", ({ percent, bytesPerSecond, transferred, total }) =>
    set({ status: "downloading", downloadProgress: { percent, bytesPerSecond, transferred, total } }));
  updater.on("update-downloaded", async (info) => {
    // On a Mac the system still unpacks and checks it. Restarting before that would only end Tron.
    const inPlace = process.platform === "darwin" && new Promise<void>((done) => squirrel.once("update-downloaded", () => done()));
    await inPlace;
    set({ status: "downloaded", updateInfo: about(info) });
  });
  updater.on("error", (error) => {
    const failed = state.status === "downloading" || state.status === "installing" ? state.status : "checking";
    if (failed === "checking" && unasked) return;
    clearTimeout(quitting);
    set({ status: "error", failed, lastError: error?.message || String(error) });
  });
  return updater;
}

/** Loaded when it is needed, because it is heavy and no start should wait for it. */
let loaded: Promise<AppUpdater> | null = null;
const load = () => (loaded ??= import("electron-updater").then(({ autoUpdater }) => wire(autoUpdater)));

async function check(asked: boolean) {
  const updater = await load();
  if (asked && !updater.isUpdaterActive()) {
    return set({ status: "error", failed: "checking", lastError: "This copy of Tron cannot update itself. Get a new one from where you got it." });
  }
  unasked = !asked;
  await updater.checkForUpdates().finally(() => {
    unasked = false;
  });
}

/** What goes wrong comes as an event, so nothing here is an error for the page. */
export function registerUpdaterHandlers(getMainWindow: () => BrowserWindow | null, allowQuit: () => void) {
  mainWindow = getMainWindow;
  ipcMain.handle("updater.checkForUpdates", () => check(true).catch(() => {}));

  ipcMain.handle("updater.downloadUpdate", async () => {
    set({ status: "downloading", downloadProgress: null, failed: null, lastError: null });
    await (await load()).downloadUpdate().catch(() => {});
  });

  ipcMain.handle("updater.quitAndInstall", async () => {
    allowQuit();
    set({ status: "installing" });
    quitting = setTimeout(() => app.exit(0), QUIT_AT_LATEST_MS);
    // On Windows the installer would ask all its questions again, and wait for "Finish".
    (await load()).quitAndInstall(process.platform === "win32", true);
  });

  ipcMain.handle("updater.isFree", () => powerMonitor.getSystemIdleTime() >= FREE_S);
  ipcMain.handle("updater.getStatus", () => state);
  ipcMain.handle("updater.getVersion", () => app.getVersion());
}

/** Looks for a new version once Tron has settled, and every few hours. Nothing is downloaded before somebody says so. */
export function keepLookingForUpdates() {
  if (!app.isPackaged) return;
  const look = () => {
    if (["downloading", "downloaded", "installing"].includes(state.status)) return;
    void check(false).catch(() => {});
  };
  setTimeout(look, FIRST_CHECK_MS);
  setInterval(look, CHECK_EVERY_MS);
}
