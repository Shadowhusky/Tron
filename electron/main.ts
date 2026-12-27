import {
  app,
  BrowserWindow,
  Menu,
  MenuItemConstructorOptions,
  clipboard,
  globalShortcut,
  ipcMain,
  nativeImage,
  nativeTheme,
  shell,
  systemPreferences,
} from "electron";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { stayAwake } from "./awake";
import { refreshDockIcon } from "./dockIcon";
import { keepAlive } from "./keepAlive";
import { power, watchPower } from "./power";
import { MODEL_PROXY, serveModelProxy, stopModelRequests } from "./modelProxy";
import { watchFolders } from "./openFolder";
import { noteTrouble, watchForTrouble } from "./trouble";
import { limitWebPages } from "./webPages";
import { placeForWindow, rememberPlace } from "./windowPlace";
import { registerTerminalHandlers, cleanupAllSessions, persistAllHistory, getSessions } from "./ipc/terminal";
import { registerSystemHandlers } from "./ipc/system";
import { registerAIHandlers } from "./ipc/ai";
import { registerConfigHandlers } from "./ipc/config";
import { registerSSHHandlers, cleanupAllSSHSessions } from "./ipc/ssh";
import { registerWebServerHandlers, startWebServerManaged, stopWebServerSync, readWebServerConfig } from "./ipc/web-server";
import { registerElsewhereHandlers, windowClosed } from "./ipc/elsewhere";
import { keepLookingForUpdates, registerUpdaterHandlers } from "./ipc/updater";
import { registerPointerHandlers } from "./ipc/pointer";
import { registerWebHandlers } from "./ipc/web";
import { registerSkillsHandlers } from "./ipc/skills";
import { registerAgentSessionHandlers } from "./ipc/agentSessions";
import { registerCliAgentHandlers, cleanupAllCliAgentRuns } from "./ipc/cliAgent";
import { registerMcpHandlers, stopTools } from "./ipc/mcp";
import { registerChangesHandlers } from "./ipc/changes";
import { registerChecksHandlers } from "./ipc/checks";
import { setLanguage } from "../shared/language.cjs";

// Holding a key repeats it, as in every terminal, instead of offering accents. Whoever chose otherwise keeps that.
if (process.platform === "darwin") systemPreferences.registerDefaults({ ApplePressAndHoldEnabled: false });

// In dev mode, use a separate userData directory so the dev app doesn't
// conflict with a running packaged app (LevelDB locks on localStorage).
if (!app.isPackaged && process.env.NODE_ENV !== "test" && process.env.NODE_ENV !== "production") {
  app.setPath("userData", path.join(app.getPath("userData"), "dev"));
}

// Ensure Playwright E2E tests do not mutate the user's real application state
if (process.env.TRON_TEST_PROFILE) {
  if (!fs.existsSync(process.env.TRON_TEST_PROFILE)) {
    fs.mkdirSync(process.env.TRON_TEST_PROFILE, { recursive: true });
  }
  app.setPath("userData", process.env.TRON_TEST_PROFILE);
  // On Windows, Electron does not ask the environment for it, as everything else does.
  app.setPath("home", os.homedir());
  // A hidden test run must not take the focus from whoever is at the computer.
  if (process.platform === "darwin" && process.argv.includes("--hidden")) app.setActivationPolicy("accessory");
}

// Two copies on the same data would overwrite each other's sessions.
const firstCopy = app.requestSingleInstanceLock();
if (!firstCopy) app.quit();
watchForTrouble(() => !!mainWindow);

// Note: do NOT use disable-gpu / disable-software-rasterizer — they force
// Chromium into a very slow CPU-only rendering path. The macOS
// SharedImageManager console warnings are harmless.

const isMac = process.platform === "darwin";

// --- Global State ---
let mainWindow: BrowserWindow | null = null;
let forceQuit = false;
let quitPending = false; // true when Cmd+Q / dock quit is waiting for user confirmation
let unheard: ReturnType<typeof setTimeout> | undefined;
/** Put away on a Mac, where closing the window ends nothing. */
let isAway = false;
/** When the computer began to shut down, or somebody to log out. Another program can still call that off. */
let endingSince = 0;
const isEnding = () => Date.now() - endingSince < 60_000;
power.on("ending", () => {
  endingSince = Date.now();
  persistAllHistory();
});

/** The page asks the person, for as long as they need. Only a page that does not even hear the question is closed over its head. */
function askToClose(win: BrowserWindow) {
  if (win.webContents.isCrashed()) return leave();
  win.webContents.send("window.confirmClose", { ending: isEnding(), stays: isMac && !quitPending });
  clearTimeout(unheard);
  unheard = setTimeout(leave, 5000);
}

/** Its sessions and agents go on, and so do devices. A click in the Dock brings it back as it was. */
function putAway() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  isAway = true;
  const hide = () => isAway && win.hide();
  if (!win.isFullScreen()) return hide();
  // Its own space would stay behind, black and empty.
  win.once("leave-full-screen", hide);
  win.setFullScreen(false);
}

function leave() {
  clearTimeout(unheard);
  // The latest output, in case closing is cut short.
  persistAllHistory();
  forceQuit = true;
  if (quitPending) {
    quitPending = false;
    app.quit();
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.close();
  }
}

/** The system stops Tron. There is nobody to ask and little time, and the sessions come back at the next start. */
function endNow() {
  persistAllHistory();
  forceQuit = true;
  // A page that is stopped at the same moment may never say that it is ready.
  setTimeout(() => app.exit(0), 3000);
  app.quit();
}

// --- Menu Helper ---
const createMenu = (win: BrowserWindow) => {
  const inWindow = (channel: string, ...about: unknown[]) => () => {
    if (isAway) showWindow();
    win.webContents.send(channel, ...about);
  };
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
        {
          label: app.name,
          submenu: [
            { role: "about" },
            { type: "separator" },
            { role: "services" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
      ] as MenuItemConstructorOptions[])
      : []),
    {
      label: "File",
      submenu: [
        {
          label: "New Session",
          accelerator: isMac ? "Cmd+T" : "Ctrl+Shift+T",
          click: inWindow("menu.createTab"),
        },
        {
          label: "Close Pane",
          accelerator: isMac ? "Cmd+W" : "Ctrl+Shift+W",
          // Nobody closes what they cannot see.
          click: () => isAway || win.webContents.send("menu.closeTab"),
        },
        {
          label: "Bring Back Last Closed",
          accelerator: isMac ? "Cmd+Shift+T" : "Ctrl+Shift+Z",
          click: inWindow("menu.bringBack"),
        },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "close", accelerator: "Alt+F4" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Bigger", accelerator: "CmdOrCtrl+Plus", click: inWindow("menu.size", 1) },
        { label: "Smaller", accelerator: "CmdOrCtrl+-", click: inWindow("menu.size", -1) },
        { label: "Normal Size", accelerator: isMac ? "Cmd+Alt+0" : "Ctrl+0", click: inWindow("menu.size", 0) },
        { type: "separator" },
        // Without keys: Ctrl+R belongs to the shell, and nobody wants to load a terminal again by accident.
        { label: "Reload Window", click: () => win.webContents.reload() },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        {
          label: "Learn More",
          click: async () => {
            const { shell } = await import("electron");
            await shell.openExternal("https://tronai.dev");
          },
        },
        {
          label: "GitHub",
          click: async () => {
            const { shell } = await import("electron");
            await shell.openExternal("https://github.com/Shadowhusky/Tron");
          },
        },
        {
          label: "Discord",
          click: async () => {
            const { shell } = await import("electron");
            await shell.openExternal("https://discord.gg/EeTCS7A6");
          },
        },
        { type: "separator" },
        {
          label: "Report Issue",
          click: async () => {
            const { shell } = await import("electron");
            await shell.openExternal("https://github.com/Shadowhusky/Tron/issues");
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
};

// --- Window Creation ---

/** The desk before the page has drawn it: `--side` in src/styles/tokens.css. */
const DESK = { dark: "#101113", light: "#eceef1", modern: "#0f482d" };

/** What the window needs of the settings before there is a page. */
function saved(): { look: keyof typeof DESK; size: number } {
  let config: { theme?: string; size?: number } = {};
  try {
    config = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "tron.config.json"), "utf-8"));
  } catch { /* first run */ }
  const { theme = "dark" } = config;
  const system = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  return { look: theme === "system" ? system : theme in DESK ? (theme as keyof typeof DESK) : "dark", size: sizeIn(config.size) };
}

const sizeIn = (size: unknown) => (typeof size === "number" && size >= 0.5 && size <= 3 ? size : 1);

const overlayColours = (color: string, light: boolean) => ({ color, symbolColor: light ? "#14171a" : "#eceef0" });
/** The buttons of the window are drawn by the system, so they have to follow when the page gets bigger: `--strip` in src/styles/shell.css. */
const stripOf = (size: number) => Math.round(36 * size);
const lightsAt = (size: number) => ({ x: Math.round(19 * size), y: Math.round(31 * size - 7) });

const createWindow = () => {
  const preloadPath = path.join(__dirname, "preload.js");

  const { look, size } = saved();

  const shouldHide = process.argv.includes("--hidden");
  forceQuit = false;
  quitPending = false;
  isAway = false;
  const { bounds, fills } = placeForWindow();
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 400,
    minHeight: 320,
    show: false, // Defer show until ready-to-show for faster perceived launch
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      additionalArguments: [`--model-proxy=${MODEL_PROXY}`],
      zoomFactor: size,
    },
    backgroundColor: DESK[look],
    ...(isMac
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: lightsAt(size) }
      : { titleBarStyle: "hidden", titleBarOverlay: { ...overlayColours(DESK[look], look === "light"), height: stripOf(size) } }),
  });

  createMenu(mainWindow);
  rememberPlace(mainWindow);

  // Links that escape the renderer's own handlers (target=_blank, window.open,
  // a stray <a href>, popups from the browser pane's iframe) must never open a
  // bare child window or navigate the app away from itself — they go to the
  // system browser instead.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    // The app is a single page: the only legitimate navigation is to itself
    // (a dropped file:// would otherwise replace the whole UI too).
    const page = (u: string) => u.split(/[?#]/)[0];
    if (page(url) === page(mainWindow?.webContents.getURL() ?? "")) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });

  // Show window once content is painted — avoids blank window flash on Windows
  if (!shouldHide) {
    mainWindow.once("ready-to-show", () => {
      mainWindow?.show();
      if (fills === "screen") mainWindow?.maximize();
      if (fills === "display") mainWindow?.setFullScreen(true);
    });
  }

  mainWindow.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) stopModelRequests();
  });
  keepAlive(mainWindow, () => forceQuit);
  mainWindow.on("close", (e) => {
    if (forceQuit || !mainWindow) return;
    e.preventDefault();
    askToClose(mainWindow);
  });

  // Windows ends programs without a word to the rest of Tron.
  mainWindow.on("session-end", persistAllHistory);

  mainWindow.on("closed", () => {
    stopModelRequests();
    stopTools();
    cleanupAllCliAgentRuns();
    cleanupAllSSHSessions();
    cleanupAllSessions();
    windowClosed();
    mainWindow = null;
  });

  const isDev = !app.isPackaged && process.env.NODE_ENV !== "test" && process.env.NODE_ENV !== "production";
  const devPort = process.env.PORT || 5173;
  if (isDev) {
    mainWindow.loadURL(`http://localhost:${devPort}`);
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist-react/index.html"));
  }
};

// --- Clipboard readers ---

async function fromClipboard(type: string): Promise<Blob | null> {
  const item = (await clipboard.read()).find(({ types }) => types.includes(type));
  return item ? (item.getType(type) as Promise<Blob>) : null;
}

ipcMain.handle("clipboard.readImage", async () => {
  const image = await fromClipboard("image/png");
  return image && Buffer.from(await image.arrayBuffer()).toString("base64");
});

/** A picture in a format that the window cannot read, like a photo from an iPhone. The system can. */
ipcMain.handle("file.readPicture", async (_event, { path, longest }: { path: string; longest: number }) => {
  const picture = await nativeImage.createThumbnailFromPath(path, { width: longest, height: longest }).catch(() => null);
  return picture && !picture.isEmpty() ? picture.toPNG().toString("base64") : null;
});

// Files copied in Finder or Explorer
ipcMain.handle("clipboard.readFilePaths", async () => {
  const list = await (await fromClipboard("text/uri-list"))?.text();
  const paths = list?.split(/\r?\n/).filter((line) => line.startsWith("file:")).map((url) => fileURLToPath(url));
  return paths?.length ? paths : null;
});

// --- Register all IPC handlers ---
registerTerminalHandlers(() => mainWindow);
registerSSHHandlers(() => mainWindow, getSessions);
registerSystemHandlers();
registerAIHandlers();
registerConfigHandlers();
registerWebServerHandlers();
registerElsewhereHandlers(() => mainWindow);
registerWebHandlers();
  registerPointerHandlers();
registerSkillsHandlers();
registerAgentSessionHandlers();
registerCliAgentHandlers();
registerMcpHandlers();
registerChangesHandlers();
registerChecksHandlers();
registerUpdaterHandlers(() => mainWindow, () => { forceQuit = true; });

// --- Window close response from renderer ---
ipcMain.on("window.closeHeard", (_event, answer?: { asks?: boolean }) => {
  clearTimeout(unheard);
  // A question that nobody can see would hold up the end for good.
  if (answer?.asks && mainWindow && (!mainWindow.isVisible() || mainWindow.isMinimized())) showWindow();
});
ipcMain.on("window.putAway", () => {
  clearTimeout(unheard);
  putAway();
});
ipcMain.on("window.quit", () => app.quit());
ipcMain.on("window.show", () => showWindow());
ipcMain.on("window.closeConfirmed", leave);
ipcMain.on("window.closeCancelled", () => {
  clearTimeout(unheard);
  quitPending = false;
});

// Update Windows title bar overlay colors when theme changes
let notes = 0;
ipcMain.on("trouble.note", (event, text: unknown) => {
  if (event.sender !== mainWindow?.webContents || typeof text !== "string" || ++notes > 50) return;
  noteTrouble(`page: ${text.slice(0, 8000)}`);
});

ipcMain.on("window.themeChanged", (_, { colour, light }: { colour: string; light: boolean }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setBackgroundColor(colour);
  if (!isMac) mainWindow.setTitleBarOverlay(overlayColours(colour, light));
});

ipcMain.on("window.size", (event, wanted: unknown) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  const size = sizeIn(wanted);
  mainWindow.webContents.setZoomFactor(size);
  if (isMac) mainWindow.setWindowButtonPosition(lightsAt(size));
  else mainWindow.setTitleBarOverlay({ height: stripOf(size) });
});

ipcMain.on("app.waiting", (_, count: unknown) => {
  const waiting = Number.isInteger(count) && (count as number) > 0 ? (count as number) : 0;
  if (isMac) app.dock?.setBadge(waiting ? String(waiting) : "");
  else if (process.platform === "linux") app.setBadgeCount(waiting);
});

// --- App lifecycle ---
const showWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow();
  isAway = false;
  // A test must not take the focus from whoever is at the computer.
  if (process.argv.includes("--hidden")) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
};
/** Brings Tron over whatever is in front, and puts it away again when it is in front itself. */
const summon = () => {
  if (!mainWindow?.isFocused()) return showWindow();
  if (isMac) app.hide();
  else mainWindow.minimize();
};
ipcMain.handle("app.summon", (event, keys: unknown) => {
  if (event.sender !== mainWindow?.webContents) return false;
  globalShortcut.unregisterAll();
  if (typeof keys !== "string" || !keys) return true;
  try {
    return globalShortcut.register(keys, summon);
  } catch {
    return false;
  }
});
watchFolders(() => {
  showWindow();
  mainWindow?.webContents.send("app.openFolders");
});

app.whenReady().then(async () => {
  if (!firstCopy) return;
  setLanguage(app.getSystemLocale());
  watchPower();
  stayAwake(() => mainWindow);
  // Not before, because Electron sets its own way with them until then, which ends in a question.
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, endNow);
  serveModelProxy();
  limitWebPages();
  createWindow();
  void refreshDockIcon();
  app.on("activate", () => {
    if (!mainWindow || isAway) showWindow();
  });
  app.on("second-instance", showWindow);

  // Auto-start integrated web server (auto-restarts on crash with backoff)
  const wsConfig = readWebServerConfig();
  if (wsConfig.enabled) {
    const result = await startWebServerManaged(wsConfig.port, wsConfig.expose, wsConfig.https);
    if (!result.success) {
      console.error(`[Tron] Web server initial start failed (will retry): ${result.error}`);
    }
  }

  keepLookingForUpdates();
});

app.on("window-all-closed", () => {
  // On a Mac the app stays, and so does remote access.
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (e) => {
  // ⌘Q and the Dock ask the same question as the window's close button.
  if (!forceQuit && mainWindow && !mainWindow.isDestroyed()) {
    e.preventDefault();
    quitPending = true;
    askToClose(mainWindow);
    return;
  }
  stopTools();
  cleanupAllCliAgentRuns();
  cleanupAllSSHSessions();
  cleanupAllSessions();
  stopWebServerSync();
});
