import { ipcMain, app } from "electron";
import { fork, ChildProcess } from "child_process";
import path from "path";
import net from "net";
import os from "os";
import fs from "fs";

let serverProcess: ChildProcess | null = null;
let currentPort: number | null = null;
let lastError: string | null = null;

// --- Auto-restart state ---
const MAX_RESTART_ATTEMPTS = 5;
const INITIAL_BACKOFF_MS = 1000; // 1s → 2s → 4s → 8s → 16s (capped at 30s)
const MAX_BACKOFF_MS = 30_000;

let intentionalStop = false;
let restartAttempts = 0;
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let lastStartPort = 3888;
let lastStartExpose = true;

const CONFIG_FILE = "tron.config.json";

/** Off on a new install. Settings without the key are from before 1.12.1, when it started on, so it stays on. */
export function readWebServerConfig(): { enabled: boolean; port: number; expose: boolean } {
  try {
    const configPath = path.join(app.getPath("userData"), CONFIG_FILE);
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      return {
        enabled: raw?.webServer?.enabled !== false,
        port: raw?.webServer?.port || 3888,
        expose: raw?.webServer?.expose !== false,
      };
    }
  } catch { /* use defaults */ }
  return { enabled: false, port: 3888, expose: true };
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

/** Check if a port is available. */
function isPortAvailable(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

/** Force-kill whatever process is currently bound to `port`. Used to recover
 * after restart/update when the previous Tron server child didn't release
 * the port before the new instance tried to claim it. Returns true if we
 * believe the kill actually happened (port is free afterwards). */
async function forceKillPort(port: number, host: string): Promise<boolean> {
  try {
    const { execSync } = require("child_process");
    if (process.platform === "win32") {
      execSync(
        `for /f "tokens=5" %a in ('netstat -ano ^| findstr :${port} ^| findstr LISTENING') do taskkill /PID %a /F`,
        { timeout: 5000, stdio: "ignore" },
      );
    } else {
      execSync(`lsof -ti:${port} | xargs kill -9`, { timeout: 5000, stdio: "ignore" });
    }
  } catch {
    // No process on port, or lsof/taskkill failed — fall through to the
    // availability check; the caller will decide what to do.
  }
  // Some OSes hold the port in TIME_WAIT briefly after kill; poll up to ~1.5s.
  for (let i = 0; i < 6; i++) {
    if (await isPortAvailable(port, host)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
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
    // If the previous failure was EADDRINUSE, the offending process is
    // almost always a stale Tron server child from before the update/restart.
    // Force-kill it here (not just inside startWebServer) so we attack the
    // problem head-on instead of waiting for startWebServer's own ladder.
    const portInUse =
      typeof lastError === "string" &&
      /EADDRINUSE|already in use/i.test(lastError);
    if (portInUse) {
      const host = lastStartExpose ? "0.0.0.0" : "127.0.0.1";
      console.warn(`[Tron] Previous start failed with port-in-use; force-killing port ${lastStartPort} before retry…`);
      await forceKillPort(lastStartPort, host);
    }
    const result = await startWebServer(lastStartPort, lastStartExpose);
    if (!result.success) {
      console.error(`[Tron] Web server restart failed: ${result.error}`);
      scheduleRestart();
    }
  }, backoff);
}

/** Start the web server as a forked child process. */
export async function startWebServer(port: number, expose = true): Promise<{ success: boolean; port?: number; error?: string }> {
  if (serverProcess) {
    return { success: false, error: "Server is already running" };
  }

  lastStartPort = port;
  lastStartExpose = expose;
  lastError = null;

  const serverPath = getServerPath();
  if (!fs.existsSync(serverPath)) {
    lastError = `Server not found at ${serverPath}`;
    return { success: false, error: lastError };
  }

  const host = expose ? "0.0.0.0" : "127.0.0.1";

  // Port-in-use recovery: a previous Tron server (from before update/restart)
  // can hold the port if it didn't exit cleanly. Walk a small ladder:
  //   1. requested port
  //   2. requested port after force-killing the holder
  //   3. fallback ports (port+1 ... port+4)
  // This means the user's browser bookmark to e.g. :3888 may end up on :3889
  // until next restart, but the server actually comes up — far better than
  // permanently stuck.
  let effectivePort = port;
  if (!(await isPortAvailable(port, host))) {
    console.warn(`[Tron] Port ${port} is in use; attempting force-kill of holder…`);
    const freed = await forceKillPort(port, host);
    if (!freed) {
      // Try alternate ports
      let found = false;
      for (let alt = port + 1; alt <= port + 4; alt++) {
        if (await isPortAvailable(alt, host)) {
          console.warn(`[Tron] Falling back to port ${alt}`);
          effectivePort = alt;
          found = true;
          break;
        }
      }
      if (!found) {
        lastError = `Port ${port} is already in use and nearby ports are also taken`;
        return { success: false, error: lastError };
      }
    }
  }
  // Make sure we record what we're actually starting on, so retries reuse it.
  lastStartPort = effectivePort;

  return new Promise((resolve) => {
    const isDev = !app.isPackaged;

    const child = fork(serverPath, isDev ? ["--dev"] : [], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        TRON_PORT: String(effectivePort),
        TRON_HOST: host,
        TRON_DEV: isDev ? "true" : "false",
      },
      stdio: ["pipe", "pipe", "pipe", "ipc"],
    });

    // Collect stderr for error reporting
    let stderrBuf = "";
    let startupErrorReported = false;

    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      serverProcess = null;
      currentPort = null;
      lastError = stderrBuf.trim() || "Server startup timed out (10s)";
      resolve({ success: false, error: lastError });
    }, 10_000);

    child.on("message", (msg: any) => {
      if (msg?.type === "ready") {
        clearTimeout(timeout);
        serverProcess = child;
        currentPort = msg.port || effectivePort;
        lastError = null;
        restartAttempts = 0; // Reset backoff on successful start

        // Monitor for unexpected crashes after successful startup
        child.on("exit", (crashCode) => {
          if (!intentionalStop && serverProcess === child) {
            console.error(`[Tron] Web server crashed unexpectedly (code ${crashCode}). Scheduling restart...`);
            serverProcess = null;
            currentPort = null;
            scheduleRestart();
          }
        });

        console.log(`[Tron] Web server started on port ${currentPort}`);
        resolve({ success: true, port: currentPort! });
      } else if (msg?.type === "startup_error") {
        // Server failed to bind (typically EADDRINUSE racing with a stale
        // child after restart). Capture a precise error so the retry loop
        // surfaces it instead of the generic "exited with code 1".
        startupErrorReported = true;
        lastError = `${msg.code || "Server error"}: ${msg.message || "startup failed"}`;
      }
    });

    child.on("error", (err) => {
      clearTimeout(timeout);
      serverProcess = null;
      currentPort = null;
      lastError = err.message;
      resolve({ success: false, error: lastError });
    });

    child.on("exit", (code) => {
      clearTimeout(timeout);
      if (serverProcess === child) {
        console.log(`[Tron] Web server exited with code ${code}`);
        serverProcess = null;
        currentPort = null;
      }
      // Always resolve — if the child exits before sending "ready",
      // this ensures the IPC handler doesn't hang ("reply was never sent").
      // If "ready" already resolved the Promise, this second call is a no-op.
      // Prefer the structured startup_error message (e.g. "EADDRINUSE: ...")
      // over the generic stderr/exit-code text — the retry loop uses this
      // to decide whether to force-kill the port.
      if (!startupErrorReported) {
        lastError = stderrBuf.trim() || `Server exited with code ${code}`;
      }
      resolve({ success: false, error: lastError || undefined });
    });

    // Forward server stdout/stderr to Electron's console
    child.stdout?.on("data", (data: Buffer) => {
      process.stdout.write(`[WebServer] ${data}`);
    });
    child.stderr?.on("data", (data: Buffer) => {
      stderrBuf += data.toString();
      process.stderr.write(`[WebServer] ${data}`);
    });
  });
}

/** Synchronous shutdown used from `before-quit` / `window-all-closed`. The
 * async `stopWebServer` may not complete before Electron tears down the
 * event loop on quit, which can leave the server child orphaned and
 * holding the port — the next app instance then can't bind. This variant
 * SIGKILLs the child and synchronously force-frees the port so the post-
 * quit/restart bring-up succeeds. Safe to call multiple times. */
export function stopWebServerSync(): void {
  intentionalStop = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  restartAttempts = 0;
  const child = serverProcess;
  const stoppedPort = currentPort ?? lastStartPort;
  serverProcess = null;
  currentPort = null;
  if (child) {
    try { child.kill("SIGKILL"); } catch { /* already gone */ }
  }
  // Synchronous best-effort port reap. execSync may throw if nothing is on
  // the port; that's the success case for us — swallow it.
  try {
    const { execSync } = require("child_process");
    if (process.platform === "win32") {
      execSync(
        `for /f "tokens=5" %a in ('netstat -ano ^| findstr :${stoppedPort} ^| findstr LISTENING') do taskkill /PID %a /F`,
        { timeout: 2000, stdio: "ignore" },
      );
    } else {
      execSync(`lsof -ti:${stoppedPort} | xargs kill -9 2>/dev/null || true`, {
        timeout: 2000,
        stdio: "ignore",
      });
    }
  } catch { /* nothing to kill */ }
}

/** Stop the web server process. */
export async function stopWebServer(): Promise<void> {
  intentionalStop = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  restartAttempts = 0;

  if (!serverProcess) return;

  const child = serverProcess;
  const stoppedPort = currentPort ?? lastStartPort;
  const stoppedHost = lastStartExpose ? "0.0.0.0" : "127.0.0.1";
  serverProcess = null;
  currentPort = null;

  await new Promise<void>((resolve) => {
    const forceTimeout = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { /* already dead */ }
      resolve();
    }, 3000);

    child.once("exit", () => {
      clearTimeout(forceTimeout);
      resolve();
    });

    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(forceTimeout);
      resolve();
    }
  });

  // Defence: if the OS hasn't released the port (e.g. child crashed mid-shutdown
  // leaving an orphaned listening socket, or another stray process is still on
  // it), reap it now so the next launch doesn't hit EADDRINUSE. This is the
  // counterpart to the start-time force-kill — together they survive the
  // update/restart cycle where one app instance immediately replaces another.
  if (stoppedPort && !(await isPortAvailable(stoppedPort, stoppedHost))) {
    await forceKillPort(stoppedPort, stoppedHost);
  }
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
export async function startWebServerManaged(port: number, expose = true) {
  intentionalStop = false;
  restartAttempts = 0;
  lastStartPort = port;
  lastStartExpose = expose;
  const result = await startWebServer(port, expose);
  if (!result.success) scheduleRestart();
  return result;
}

/** Get current server status. */
export function getWebServerStatus(): { running: boolean; port: number | null; expose: boolean; localIPs: string[]; error: string | null; restarting: boolean; restartAttempts: number } {
  return {
    running: serverProcess !== null && !serverProcess.killed,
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
  ipcMain.handle("webServer.start", async (_event, port: number, expose?: boolean) => {
    // Manual start from Settings should reset the restart counter so a stuck
    // server (max attempts hit) can be unwedged without restarting the app.
    intentionalStop = false;
    restartAttempts = 0;
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    return startWebServer(port || 3888, expose ?? true);
  });

  ipcMain.handle("webServer.stop", async () => {
    await stopWebServer();
    return { success: true };
  });

  ipcMain.handle("webServer.status", async () => {
    return getWebServerStatus();
  });

  ipcMain.handle("webServer.checkPort", async (_event, port: number) => {
    const available = await isPortAvailable(port);
    return { available };
  });

  ipcMain.handle("webServer.killPort", async (_event, port: number) => {
    try {
      const { execSync } = require("child_process");
      if (process.platform === "win32") {
        execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${port} ^| findstr LISTENING') do taskkill /PID %a /F`, { timeout: 5000, stdio: "ignore" });
      } else {
        execSync(`lsof -ti:${port} | xargs kill -9`, { timeout: 5000, stdio: "ignore" });
      }
      return { success: true };
    } catch {
      return { success: false };
    }
  });
}
