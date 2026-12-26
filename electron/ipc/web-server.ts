import { ipcMain, app, BrowserWindow, shell } from "electron";
import { execFile, fork, ChildProcess } from "child_process";
import path from "path";
import net from "net";
import os from "os";
import fs from "fs";
import { promisify } from "util";
import channel from "../../shared/channel.cjs";
import computer from "../../shared/computer.cjs";
import { lendKeychain } from "../storage";
import { power } from "../power";
import { answers } from "./sshForward";

const run = promisify(execFile);

let serverProcess: ChildProcess | null = null;
let currentPort: number | null = null;
let lastError: string | null = null;
let askServer: channel.Asking | null = null;

type Telling = ((what: string, data?: unknown) => void) | null;
const moreAnswers: Record<string, (data: never) => unknown> = {};
const servedBy: ((tell: Telling) => void)[] = [];

/** More that the web server may ask the app, and `served` hears how to tell it things while it runs. */
export function serveFromApp(answers: typeof moreAnswers, served: (tell: Telling) => void) {
  Object.assign(moreAnswers, answers);
  servedBy.push(served);
}
const served = (tell: Telling) => servedBy.forEach((hear) => hear(tell));

/** The server keeps the devices that may use this computer, and its own connections. */
function askTheServer<T>(what: string, data?: unknown) {
  if (!serverProcess || !askServer) return Promise.reject(new Error("Remote access is off."));
  return askServer<T>(what, data);
}
const tellWindows = (channel: string, data: unknown) =>
  BrowserWindow.getAllWindows().forEach((win) => !win.isDestroyed() && win.webContents.send(channel, data));

// --- Auto-restart state ---
const MAX_RESTART_ATTEMPTS = 5;
const INITIAL_BACKOFF_MS = 1000; // 1s → 2s → 4s → 8s → 16s (capped at 30s)
const MAX_BACKOFF_MS = 30_000;

let intentionalStop = false;
let claiming = false;
let restartAttempts = 0;
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let lastStartPort = 3888;
let lastStartExpose = true;
let lastStartHttps = false;

const CONFIG_FILE = "tron.config.json";

/** Off on a new install. Settings without the key are from before 1.12.1, when it started on, so it stays on. */
export function readWebServerConfig(): { enabled: boolean; port: number; expose: boolean; https: boolean } {
  try {
    const configPath = path.join(app.getPath("userData"), CONFIG_FILE);
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      return {
        enabled: raw?.webServer?.enabled !== false,
        port: raw?.webServer?.port || 3888,
        expose: raw?.webServer?.expose !== false,
        https: raw?.webServer?.https === true,
      };
    }
  } catch { /* use defaults */ }
  return { enabled: false, port: 3888, expose: true, https: false };
}

/** Resolve path to the server entry point (dev vs production). */
function getServerPath(): string {
  if (app.isPackaged) {
    // Production: use the asar-unpacked copy so the forked child process
    // can resolve node_modules (express, ws, etc.) via normal require paths.
    return path.join(process.resourcesPath, "app.asar.unpacked", "dist-server", "index.js");
  }
  // Dev: built server is at project root dist-server/
  return path.join(__dirname, "../../dist-server/index.js");
}

interface Holder { pid: number; ppid: number; command: string }

/** The programs that listen on a port, never the ones that are only connected to it. */
async function holdersOf(port: number): Promise<Holder[]> {
  try {
    if (process.platform === "win32") return await windowsHoldersOf(port);
    const { stdout: pids } = await run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { timeout: 5000 });
    const { stdout } = await run("ps", ["-o", "pid=,ppid=,command=", "-p", pids.trim().split(/\s+/).join(",")], { timeout: 5000 });
    return stdout.split("\n").flatMap((line) => {
      const [, pid, ppid, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
      return command ? [{ pid: Number(pid), ppid: Number(ppid), command }] : [];
    });
  } catch {
    return [];
  }
}

async function windowsHoldersOf(port: number): Promise<Holder[]> {
  const { stdout } = await run("netstat", ["-ano", "-p", "TCP"], { timeout: 5000, windowsHide: true });
  // The state column is translated. A socket that listens has no peer.
  const pids = [...stdout.matchAll(/^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+\S+\s+(\d+)/gm)].filter((m) => Number(m[1]) === port).map((m) => Number(m[2]));
  return Promise.all([...new Set(pids)].map(async (pid) => {
    const { stdout: row } = await run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { timeout: 5000, windowsHide: true });
    return { pid, ppid: 0, command: /^"([^"]+)"/m.exec(row)?.[1] ?? "" };
  }));
}

/** "/Applications/Foo Bar.app/Contents/MacOS/Foo --x" is Foo Bar, "/usr/bin/python3 -m http.server" is python3. */
export function programName(command: string): string {
  return /([^/]+)\.app\//.exec(command)?.[1] ?? command.split(/\s/)[0].split(/[/\\]/).pop()!;
}

/** Free to listen on. A wildcard address can be shared on macOS, so nothing may answer there either. */
async function isPortAvailable(port: number, host = "0.0.0.0"): Promise<boolean> {
  if ((await answers(port, "127.0.0.1")) || (await answers(port, "::1"))) return false;
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, host);
  });
}

async function becomesFree(port: number, host: string, ms: number): Promise<boolean> {
  for (const until = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 150))) {
    if (await isPortAvailable(port, host)) return true;
    if (Date.now() > until) return false;
  }
}

const PACKAGED_SERVER = path.join("app.asar.unpacked", "dist-server", "index.js");

/** Longer than a server of ours needs to close. */
const CLOSING_MS = 3000;

/**
 * The first port from `port` on that this server can have. Another program
 * keeps its port. Only a server that an older Tron left behind is stopped, and
 * one that is just closing gets a moment: the devices know this port.
 */
async function claimPort(port: number, host: string): Promise<number | null> {
  if (await isPortAvailable(port, host)) return port;
  const holders = await holdersOf(port);
  const ours = holders.filter((h) => h.command.includes(PACKAGED_SERVER) || h.command.includes(getServerPath()));
  for (const { pid } of ours.filter((h) => h.ppid === 1)) {
    try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  }
  // Nobody has it when it was closed while we asked.
  if ((ours.length || !holders.length) && (await becomesFree(port, host, CLOSING_MS))) return port;
  for (let next = port + 1; next <= port + 4; next++) {
    if (await isPortAvailable(next, host)) return next;
  }
  return null;
}

/** Schedule an auto-restart with exponential backoff. */
function scheduleRestart() {
  if (intentionalStop) return;
  if (restartAttempts >= MAX_RESTART_ATTEMPTS) {
    console.error(`[Tron] Web server restart limit reached (${MAX_RESTART_ATTEMPTS} attempts). Giving up.`);
    return;
  }
  const backoff = Math.min(INITIAL_BACKOFF_MS * 2 ** restartAttempts, MAX_BACKOFF_MS);
  restartAttempts++;
  console.log(`[Tron] Scheduling web server restart in ${backoff}ms (attempt ${restartAttempts}/${MAX_RESTART_ATTEMPTS})...`);
  restartTimer = setTimeout(async () => {
    restartTimer = null;
    const result = await startWebServer(lastStartPort, lastStartExpose, lastStartHttps);
    if (!result.success) scheduleRestart();
  }, backoff);
}

function cancelRestart() {
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;
  restartAttempts = 0;
}

/** Start the web server as a forked child process. */
export async function startWebServer(port: number, expose = true, https = false): Promise<{ success: boolean; port?: number; error?: string }> {
  if (serverProcess || claiming) return { success: false, error: "Server is already running" };

  const fail = (error: string) => {
    console.error(`[Tron] Web server did not start: ${error}`);
    lastError = error;
    return { success: false, error };
  };
  lastStartExpose = expose;
  lastStartHttps = https;
  lastError = null;

  const serverPath = getServerPath();
  if (!fs.existsSync(serverPath)) return fail(`Server not found at ${serverPath}`);

  const host = expose ? "0.0.0.0" : "127.0.0.1";
  claiming = true;
  const claimed = await claimPort(port, host).finally(() => (claiming = false));
  if (intentionalStop) return fail("It was stopped");
  if (claimed === null) return fail(`Port ${port} is already in use and nearby ports are also taken`);
  lastStartPort = claimed;

  return new Promise((resolve) => {
    // As the window does: Vite only runs with `npm run dev`.
    const isDev = !app.isPackaged && process.env.NODE_ENV !== "test" && process.env.NODE_ENV !== "production";
    const child = fork(serverPath, isDev ? ["--dev"] : [], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        TRON_PORT: String(claimed),
        TRON_HOST: host,
        TRON_DEV: isDev ? "true" : "false",
        TRON_DESKTOP: "1",
        TRON_HTTPS: https ? "tailscale" : "",
      },
      stdio: ["pipe", "pipe", "pipe", "ipc"],
    });
    serverProcess = child;
    askServer = channel.connect(child, {
      ...lendKeychain,
      ...moreAnswers,
      "devices.changed": (data: unknown) => tellWindows("devices.changed", data),
    });
    served((what, data) => channel.tell(child, what, data));

    let ready = false;
    let trouble = "";
    const timeout = setTimeout(() => {
      trouble ||= "Server startup timed out (10s)";
      child.kill("SIGKILL");
    }, 10_000);

    const ended = (reason: string) => {
      clearTimeout(timeout);
      const current = serverProcess === child;
      if (current) {
        serverProcess = null;
        currentPort = null;
        served(null);
      }
      if (!ready) return resolve(fail(trouble.trim() || reason));
      if (current && !intentionalStop) {
        console.error(`[Tron] Web server ended unexpectedly (${reason})`);
        scheduleRestart();
      }
    };

    child.on("message", (msg: { type?: string; port?: number; code?: string; message?: string }) => {
      if (msg?.type === "ready") {
        clearTimeout(timeout);
        ready = true;
        currentPort = msg.port || claimed;
        restartAttempts = 0;
        console.log(`[Tron] Web server started on port ${currentPort}`);
        resolve({ success: true, port: currentPort });
      } else if (msg?.type === "startup_error") {
        trouble = msg.message || msg.code || "Server error";
      }
    });
    child.on("error", (err) => ended(err.message));
    child.on("exit", (code) => ended(`Server exited with code ${code}`));

    child.stdout?.on("data", (data: Buffer) => process.stdout.write(`[WebServer] ${data}`));
    child.stderr?.on("data", (data: Buffer) => {
      if (!ready) trouble = (trouble + data).slice(-2000);
      process.stderr.write(`[WebServer] ${data}`);
    });
  });
}

/** For quitting, where nothing can be awaited. The server ends by itself once this process is gone. */
export function stopWebServerSync(): void {
  intentionalStop = true;
  cancelRestart();
  const child = serverProcess;
  serverProcess = null;
  currentPort = null;
  served(null);
  child?.kill("SIGTERM");
}

/** Stop the web server process. */
export async function stopWebServer(): Promise<void> {
  const child = serverProcess;
  stopWebServerSync();
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 3000);
    child.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
  });
}

/** Get non-internal IPv4 addresses for this machine. */
function getLocalIPs(): string[] {
  const interfaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const iface of Object.values(interfaces)) {
    if (!iface) continue;
    for (const info of iface) {
      // Node 18.4+ returns family as number (4/6), older versions as string ("IPv4"/"IPv6")
      const isIPv4 = info.family === "IPv4" || (info.family as unknown) === 4;
      if (isIPv4 && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

/**
 * Start the web server with automatic restart on crash.
 * Use this instead of `startWebServer` for the initial app startup.
 */
export async function startWebServerManaged(port: number, expose = true, https = false) {
  intentionalStop = false;
  restartAttempts = 0;
  lastStartPort = port;
  const result = await startWebServer(port, expose, https);
  if (!result.success) scheduleRestart();
  return result;
}

/** Get current server status. */
export function getWebServerStatus(): { running: boolean; port: number | null; expose: boolean; localIPs: string[]; error: string | null; restarting: boolean; restartAttempts: number } {
  return {
    running: currentPort !== null,
    port: currentPort,
    expose: lastStartExpose,
    localIPs: getLocalIPs(),
    error: lastError,
    restarting: restartTimer !== null,
    restartAttempts,
  };
}

/** Register all web server IPC handlers. */
export function registerWebServerHandlers() {
  // Its connections slept too.
  for (const event of ["sleep", "wake"]) power.on(event, () => askTheServer(`power.${event}`).catch(() => {}));
  ipcMain.handle("webServer.start", async (_event, port: number, expose?: boolean, https?: boolean) => {
    // Manual start from Settings should reset the restart counter so a stuck
    // server (max attempts hit) can be unwedged without restarting the app.
    intentionalStop = false;
    cancelRestart();
    return startWebServer(port || 3888, expose ?? true, https === true);
  });

  ipcMain.handle("webServer.stop", async () => {
    await stopWebServer();
    return { success: true };
  });

  ipcMain.handle("webServer.status", () => getWebServerStatus());

  ipcMain.handle("devices.list", () => askTheServer("devices.list"));
  ipcMain.handle("devices.code", () => askTheServer("devices.code"));
  ipcMain.handle("devices.remove", (_event, id: string) => askTheServer("devices.remove", String(id)));
  ipcMain.handle("devices.https", () => askTheServer("devices.https"));
  ipcMain.handle("devices.httpsAgain", () => askTheServer("devices.httpsAgain"));
  ipcMain.handle("devices.self", () => computer.introduction());
  // The browser here comes in like any other device, so it is in the list and can be removed.
  ipcMain.handle("devices.open", async () => {
    const { code } = await askTheServer<{ code: string }>("devices.code");
    await shell.openExternal(`http://127.0.0.1:${currentPort}/#${code}`);
  });

  ipcMain.handle("webServer.checkPort", async (_event, port: number) => {
    if (await isPortAvailable(port)) return { available: true };
    const [holder] = await holdersOf(port);
    return { available: false, by: holder && programName(holder.command) };
  });

  // Only after someone has said yes to stopping the program that holds the port.
  ipcMain.handle("webServer.killPort", async (_event, port: number) => {
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      for (const { pid } of await holdersOf(port)) {
        try { process.kill(pid, signal); } catch { /* gone, or not ours to stop */ }
      }
      if (await becomesFree(port, "0.0.0.0", 2000)) return { success: true };
    }
    return { success: false };
  });
}
