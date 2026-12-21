import connections from "../../shared/connections.cjs";
import { ipcMain, BrowserWindow, app } from "electron";
import { Client, ConnectConfig } from "ssh2";
import { bufferIfExecActive, loadPersistedHistory } from "./terminal";
import {
  ForwardManager,
  missingRememberedForwards,
  preserveProfileForwards,
  sameForwardSpec,
  toPersistedSpec,
  validateForwardSpec,
  type ForwardRecord,
  type ForwardSpec,
} from "./sshForward";
import fs from "fs";
import path from "path";
import os from "os";

// --- Types ---

interface SSHConnectionConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authMethod: "password" | "key" | "agent";
  privateKeyPath?: string;
  password?: string;
  passphrase?: string;
  saveCredentials?: boolean;
  fingerprint?: string;
  lastConnected?: number;
  cols?: number;
  rows?: number;
  sessionId?: string;
}

interface SSHProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authMethod: "password" | "key" | "agent";
  privateKeyPath?: string;
  saveCredentials?: boolean;
  savedPassword?: string;
  savedPassphrase?: string;
  fingerprint?: string;
  lastConnected?: number;
  forwards?: ForwardSpec[];
}

interface Disposable {
  dispose(): void;
}

// --- PtyLike interface matching node-pty.IPty ---

export interface PtyLike {
  onData(cb: (data: string) => void): Disposable;
  onExit(cb: (info: { exitCode: number }) => void): Disposable;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  pid: number;
}

// --- Friendly error messages ---

function friendlySSHError(err: Error, config: SSHConnectionConfig): string {
  const msg = err.message || "";
  if (/All configured authentication methods failed/i.test(msg)) {
    if (config.authMethod === "password") {
      return `Authentication failed — incorrect password for ${config.username}@${config.host}`;
    } else if (config.authMethod === "key") {
      return `Authentication failed — the server rejected the private key for ${config.username}@${config.host}. Check that the key is authorized and the passphrase is correct.`;
    } else if (config.authMethod === "agent") {
      return `Authentication failed — SSH agent has no key accepted by ${config.host}. Make sure your agent has the correct key loaded.`;
    }
    return `Authentication failed for ${config.username}@${config.host}`;
  }
  if (/ECONNREFUSED/i.test(msg)) {
    return `Connection refused — ${config.host}:${config.port || 22} is not accepting SSH connections`;
  }
  if (/ENOTFOUND|getaddrinfo/i.test(msg)) {
    return `Host not found — could not resolve "${config.host}"`;
  }
  if (/ETIMEDOUT|timed? ?out/i.test(msg)) {
    return `Connection timed out — ${config.host}:${config.port || 22} did not respond`;
  }
  if (/EHOSTUNREACH/i.test(msg)) {
    return `Host unreachable — cannot reach ${config.host}`;
  }
  if (/ECONNRESET/i.test(msg)) {
    return `Connection reset by ${config.host}`;
  }
  if (/no such file|ENOENT/i.test(msg) && config.authMethod === "key") {
    return `Private key file not found: ${config.privateKeyPath}`;
  }
  return msg;
}

// --- SSH Session Class ---

let nextSyntheticPid = -1000;

class SSHSession implements PtyLike {
  pid: number;
  private client: Client;
  private channel: any | null = null;
  private dataListeners: ((data: string) => void)[] = [];
  // The first output can arrive with the answer that opens the shell, before anyone listens.
  private unheard = "";
  private exitListeners: ((info: { exitCode: number }) => void)[] = [];
  private _connected = false;
  private cachedCwd: string | null = null;
  private cachedSystemInfo: { platform: string; arch: string; shell: string; release: string } | null = null;

  constructor() {
    this.pid = nextSyntheticPid--;
    this.client = new Client();
  }

  get connected() { return this._connected; }
  get sshClient() { return this.client; }
  /** Gives up at once, also while the host has not answered yet. */
  abandon() { this.client.destroy(); }

  async connect(config: SSHConnectionConfig, cols: number, rows: number): Promise<void> {
    const trust = connections.verify(config, readProfiles());
    config.fingerprint = trust.pin;
    if (config.authMethod === "agent" && !process.env.SSH_AUTH_SOCK)
      throw new Error("SSH agent not available on the Tron host. Select a key file or password.");
    if (config.authMethod === "password" && !config.password)
      throw new Error("No saved password. Open SSH Connection and enter a password.");
    const connectConfig: ConnectConfig = {
      ...trust.options,
      host: config.host,
      port: config.port || 22,
      username: config.username,
      readyTimeout: 10000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 3,
    };

    if (config.authMethod === "password") {
      connectConfig.password = config.password;
    } else if (config.authMethod === "key") {
      if (config.privateKeyPath) {
        const keyPath = config.privateKeyPath.replace(/^~/, os.homedir());
        connectConfig.privateKey = fs.readFileSync(keyPath);
      }
      if (config.passphrase) {
        connectConfig.passphrase = config.passphrase;
      }
    } else if (config.authMethod === "agent") {
      connectConfig.agent = process.env.SSH_AUTH_SOCK;
    }

    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("SSH connection timed out"));
        this.client.end();
      }, 15000);

      this.client.on("ready", () => {
        this.client.shell(
          { term: "xterm-256color", cols, rows },
          (err: Error | undefined, stream: any) => {
            clearTimeout(timeout);
            if (err) {
              this.client.end();
              reject(err);
              return;
            }
            this._connected = true;
            this.channel = stream;

            stream.on("data", (data: Buffer) => this.receive(data.toString("utf-8")));

            stream.stderr?.on("data", (data: Buffer) => this.receive(data.toString("utf-8")));

            stream.on("close", () => {
              this.client.end();
              this._connected = false;
              for (const listener of this.exitListeners) listener({ exitCode: 0 });
            });

            resolve();
          },
        );
      });

      this.client.on("error", (err: Error) => {
        clearTimeout(timeout);
        this._connected = false;
        reject(new Error(trust.error() || friendlySSHError(err, config)));
      });

      this.client.on("close", () => {
        clearTimeout(timeout);
        reject(new Error(trust.error() || "SSH connection closed before the shell opened."));
        this._connected = false;
        for (const listener of this.exitListeners) listener({ exitCode: 0 });
      });

      try { this.client.connect(connectConfig); }
      catch (error) { clearTimeout(timeout); reject(error); }
    });
  }

  private receive(data: string) {
    if (!this.dataListeners.length) this.unheard += data;
    else for (const listener of this.dataListeners) listener(data);
  }

  onData(cb: (data: string) => void): Disposable {
    this.dataListeners.push(cb);
    if (this.unheard) {
      const first = this.unheard;
      this.unheard = "";
      cb(first);
    }
    return {
      dispose: () => {
        const idx = this.dataListeners.indexOf(cb);
        if (idx >= 0) this.dataListeners.splice(idx, 1);
      },
    };
  }

  onExit(cb: (info: { exitCode: number }) => void): Disposable {
    this.exitListeners.push(cb);
    return {
      dispose: () => {
        const idx = this.exitListeners.indexOf(cb);
        if (idx >= 0) this.exitListeners.splice(idx, 1);
      },
    };
  }

  write(data: string): void {
    if (this.channel) this.channel.write(data);
  }

  resize(cols: number, rows: number): void {
    if (this.channel) this.channel.setWindow(rows, cols, rows * 16, cols * 8);
  }

  kill(): void {
    try { this.channel?.close(); } catch { /* ignore */ }
    try { this.client.end(); } catch { /* ignore */ }
    this._connected = false;
  }

  async exec(command: string, timeout = 30000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("SSH exec timed out")), timeout);
      this.client.exec(command, (err: Error | undefined, stream: any) => {
        if (err) { clearTimeout(timer); reject(err); return; }
        let stdout = "";
        let stderr = "";
        stream.on("data", (data: Buffer) => { stdout += data.toString("utf-8"); });
        stream.stderr.on("data", (data: Buffer) => { stderr += data.toString("utf-8"); });
        stream.on("close", (code: number) => {
          clearTimeout(timer);
          resolve({ stdout, stderr, exitCode: code ?? 0 });
        });
      });
    });
  }

  async getCwd(): Promise<string | null> {
    try {
      const result = await this.exec("pwd", 5000);
      const cwd = result.stdout.trim();
      if (cwd) { this.cachedCwd = cwd; return cwd; }
      return this.cachedCwd;
    } catch { return this.cachedCwd; }
  }

  async getSystemInfo(): Promise<{ platform: string; arch: string; shell: string; release: string }> {
    if (this.cachedSystemInfo) return this.cachedSystemInfo;
    try {
      const [p, a, s, r] = await Promise.all([
        this.exec("uname -s", 5000),
        this.exec("uname -m", 5000),
        this.exec("echo $SHELL", 5000),
        this.exec("uname -r", 5000),
      ]);
      this.cachedSystemInfo = {
        platform: p.stdout.trim().toLowerCase() || "linux",
        arch: a.stdout.trim() || "unknown",
        shell: path.basename(s.stdout.trim() || "bash"),
        release: r.stdout.trim() || "unknown",
      };
      return this.cachedSystemInfo;
    } catch {
      return { platform: "linux", arch: "unknown", shell: "bash", release: "unknown" };
    }
  }

  async getCompletions(prefix: string): Promise<string[]> {
    try {
      const parts = prefix.trim().split(/\s+/);
      const safeWord = (parts.length <= 1 ? (parts[0] || "") : parts[parts.length - 1]).replace(/"/g, '\\"');
      const compType = parts.length <= 1 ? "-abck" : "-df";
      const cmd = `bash -c 'compgen ${compType} "${safeWord}" 2>/dev/null | sort -u | head -30'`;
      const result = await this.exec(cmd, 5000);
      const results = result.stdout.trim().split("\n").filter(Boolean);
      return [...new Set(results)].sort((a: string, b: string) => a.length - b.length).slice(0, 15);
    } catch { return []; }
  }

  async checkCommand(command: string): Promise<boolean> {
    try {
      const result = await this.exec(`which ${command}`, 5000);
      return result.exitCode === 0;
    } catch { return false; }
  }
}

// --- Tracking ---

export const sshSessionIds = new Set<string>();
export const sshSessions = new Map<string, SSHSession>();
/** Still connecting, so that `ssh.disconnect` can cancel them. */
const connecting = new Map<string, SSHSession>();
/** sessionId → SSH profile id, so forwards can be remembered per profile. */
const sshSessionProfiles = new Map<string, string>();

let emitForwards: (sessionId: string, forwards: ForwardRecord[]) => void = () => {};
const forwardManager = new ForwardManager((sessionId, forwards) => emitForwards(sessionId, forwards));

// --- Profile Persistence ---

function getProfilesPath(): string {
  const dir = path.join(app.getPath("userData"), "ssh-profiles");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "profiles.json");
}

function readProfiles(): SSHProfile[] {
  try {
    const filePath = getProfilesPath();
    if (!fs.existsSync(filePath)) return [];
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch { return []; }
}

function writeProfiles(profiles: SSHProfile[]): boolean {
  try {
    fs.writeFileSync(getProfilesPath(), JSON.stringify(profiles, null, 2), { encoding: "utf-8", mode: 0o600 });
    return true;
  } catch { return false; }
}

/**
 * Run a profile's remembered forwards on one of its live sessions (the newest)
 * — once per profile, so splits and duplicate tabs don't each grab a port.
 * Called on connect and when a session ends, which hands the forwards over.
 */
function applyRememberedForwards(profileId: string): void {
  const specs = readProfiles().find((p) => p.id === profileId)?.forwards || [];
  if (!specs.length) return;
  const live = [...sshSessionProfiles].filter(([sid, pid]) => pid === profileId && sshSessions.has(sid)).map(([sid]) => sid);
  const target = live[live.length - 1];
  if (!target) return;
  const running = live.flatMap((sid) => forwardManager.list(sid));
  for (const spec of missingRememberedForwards(specs, running)) {
    forwardManager.add(target, sshSessions.get(target)!.sshClient, spec, { persist: true }).catch(() => {});
  }
}

function updateProfileForwards(sessionId: string, update: (forwards: ForwardSpec[]) => ForwardSpec[]): void {
  const profileId = sshSessionProfiles.get(sessionId);
  if (!profileId) return;
  const profiles = readProfiles();
  const profile = profiles.find((p) => p.id === profileId);
  if (!profile) return;
  profile.forwards = update(profile.forwards || []);
  writeProfiles(profiles);
}

// --- Register IPC Handlers ---

export function registerSSHHandlers(
  getMainWindow: () => BrowserWindow | null,
  getSessions: () => Map<string, any>,
  getSessionHistory: () => Map<string, string>,
) {
  emitForwards = (sessionId, forwards) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send("ssh.forwardsChanged", { sessionId, forwards });
  };

  ipcMain.handle("connections.discover", (_, data) => connections.discover(data.source, data.refresh));
  ipcMain.handle("connections.reach", (_, config) => connections.reach(config));
  ipcMain.handle("ssh.inspectHost", (_, config) => connections.inspectHost(config));
  ipcMain.handle("ssh.chooseKey", async () => {
    const { dialog } = await import("electron");
    const result = await dialog.showOpenDialog({ title: "Choose SSH private key", defaultPath: path.join(os.homedir(), ".ssh"), properties: ["openFile","showHiddenFiles"] });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle("ssh.connect", async (_event, config: SSHConnectionConfig) => {
    const session = new SSHSession();
    const sessionId = config.sessionId || `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    connecting.set(sessionId, session);
    try {
      await session.connect(config, config.cols || 80, config.rows || 30);
    } finally {
      connecting.delete(sessionId);
    }

    // Reconnecting a pane in place: retire whatever is still registered under its id
    const stale = sshSessions.get(sessionId);
    if (stale) {
      forwardManager.closeSession(sessionId);
      stale.kill();
    }

    // Register in tracking
    sshSessionIds.add(sessionId);
    sshSessions.set(sessionId, session);
    sshSessionProfiles.set(sessionId, config.id);

    const sessions = getSessions();
    const history = getSessionHistory();
    sessions.set(sessionId, session);
    // Same-id reconnect keeps the pane's earlier output
    history.set(sessionId, history.get(sessionId) ?? loadPersistedHistory(sessionId));

    const mainWindow = getMainWindow();

    // Wire data/exit — route through display buffer for sentinel stripping during execInTerminal
    const sendToRenderer = (cleaned: string) => {
      if (mainWindow && !mainWindow.isDestroyed() && cleaned) {
        mainWindow.webContents.send("terminal.incomingData", { id: sessionId, data: cleaned });
      }
    };
    session.onData((data) => {
      const currentHistory = history.get(sessionId) || "";
      if (currentHistory.length < 100000) {
        history.set(sessionId, currentHistory + data);
      } else {
        history.set(sessionId, currentHistory.slice(-80000) + data);
      }
      // During execInTerminal: buffer and strip sentinels
      if (bufferIfExecActive(sessionId, data, sendToRenderer)) return;
      sendToRenderer(data);
    });

    session.onExit(() => {
      if (sshSessions.get(sessionId) !== session) return; // replaced by an in-place reconnect
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("terminal.exit", { id: sessionId, exitCode: 0 });
        mainWindow.webContents.send("ssh.statusChange", { sessionId, status: "disconnected" });
      }
      forwardManager.closeSession(sessionId);
      sessions.delete(sessionId);
      // History is kept: the pane outlives the drop, an in-place reconnect
      // continues it, and terminal.close clears it.
      sshSessionIds.delete(sessionId);
      sshSessions.delete(sessionId);
      sshSessionProfiles.delete(sessionId);
      applyRememberedForwards(config.id);
    });

    // Save profile
    const profiles = readProfiles();
    const existingIdx = profiles.findIndex((p: SSHProfile) => p.id === config.id);
    const savedForwards = existingIdx >= 0 ? profiles[existingIdx].forwards : undefined;
    if (config.saveCredentials || config.name) {
      const profile: SSHProfile = {
        id: config.id,
        name: config.name || `${config.username}@${config.host}`,
        host: config.host,
        port: config.port,
        username: config.username,
        authMethod: config.authMethod,
        privateKeyPath: config.privateKeyPath,
        saveCredentials: config.saveCredentials,
        savedPassword: config.saveCredentials ? config.password : undefined,
        savedPassphrase: config.saveCredentials ? config.passphrase : undefined,
        fingerprint: config.fingerprint,
        lastConnected: Date.now(),
        forwards: savedForwards,
      };
      if (existingIdx >= 0) profiles[existingIdx] = profile;
      else profiles.push(profile);
      writeProfiles(profiles);
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("ssh.statusChange", { sessionId, status: "connected" });
    }

    applyRememberedForwards(config.id);

    return { sessionId };
  });

  ipcMain.handle("ssh.forward.add", async (_event, data: { sessionId: string; persist?: boolean } & Record<string, unknown>) => {
    const session = sshSessions.get(data?.sessionId);
    if (!session) throw new Error("Not an active SSH session");
    const spec = validateForwardSpec(data);
    if (typeof spec === "string") throw new Error(spec);
    const record = await forwardManager.add(data.sessionId, session.sshClient, spec, { persist: data.persist });
    if (data.persist && record.status === "active") {
      const saved = toPersistedSpec(record);
      updateProfileForwards(data.sessionId, (list) => [...list.filter((f) => !sameForwardSpec(f, saved)), saved]);
    }
    return record;
  });

  ipcMain.handle("ssh.forward.remove", (_event, data: { sessionId: string; id: string }) => {
    const record = forwardManager.list(data?.sessionId).find((f) => f.id === data?.id);
    if (!record) return false;
    if (record.persist) {
      const saved = toPersistedSpec(record);
      updateProfileForwards(data.sessionId, (list) => list.filter((f) => !sameForwardSpec(f, saved)));
    }
    return forwardManager.remove(data.sessionId, data.id);
  });

  ipcMain.handle("ssh.forward.list", (_event, sessionId: string) => forwardManager.list(sessionId));

  ipcMain.handle("ssh.testConnection", async (_event, config: any) => {
    const trust = connections.verify(config, readProfiles());
    const client = new Client();
    const connectConfig: ConnectConfig = {
      ...trust.options,
      host: config.host,
      port: config.port || 22,
      username: config.username,
      readyTimeout: 10000,
    };

    if (config.authMethod === "password") {
      connectConfig.password = config.password;
    } else if (config.authMethod === "key") {
      if (config.privateKeyPath) {
        try {
          const keyPath = config.privateKeyPath.replace(/^~/, os.homedir());
          connectConfig.privateKey = fs.readFileSync(keyPath);
        } catch (e: any) {
          return { success: false, error: `Cannot read key file: ${e.message}` };
        }
      }
      if (config.passphrase) connectConfig.passphrase = config.passphrase;
    } else if (config.authMethod === "agent") {
      connectConfig.agent = process.env.SSH_AUTH_SOCK;
      if (!connectConfig.agent) {
        return { success: false, error: "SSH_AUTH_SOCK not set — SSH agent not available" };
      }
    }

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        client.end();
        resolve({ success: false, error: "Connection timed out" });
      }, 10000);

      client.on("ready", () => {
        clearTimeout(timeout);
        client.end();
        resolve({ success: true });
      });

      client.on("error", (err: Error) => {
        clearTimeout(timeout);
        resolve({ success: false, error: trust.error() || err.message });
      });

      client.connect(connectConfig);
    });
  });

  ipcMain.handle("ssh.disconnect", (_event, sessionId: string) => {
    connecting.get(sessionId)?.abandon();
    const session = sshSessions.get(sessionId);
    if (!session) return false;
    session.kill();
    return true;
  });

  ipcMain.handle("ssh.profiles.read", () => {
    return readProfiles();
  });

  ipcMain.handle("ssh.profiles.write", (_event, profiles: SSHProfile[]) => {
    return writeProfiles(preserveProfileForwards(readProfiles(), profiles));
  });
}

export function cleanupAllSSHSessions() {
  for (const sessionId of sshSessions.keys()) forwardManager.closeSession(sessionId);
  for (const [, session] of sshSessions) {
    try { session.kill(); } catch { /* ignore */ }
  }
  sshSessions.clear();
  sshSessionIds.clear();
}
