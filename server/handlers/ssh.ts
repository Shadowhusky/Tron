import connections from "../../shared/connections.cjs";
import { Client, ClientChannel, ConnectConfig } from "ssh2";
import fs from "fs";
import path from "path";
import os from "os";
import { EventPusher, pushSessionData } from "./terminal.js";
import {
  ForwardManager,
  missingRememberedForwards,
  preserveProfileForwards,
  sameForwardSpec,
  toPersistedSpec,
  validateForwardSpec,
  type ForwardRecord,
  type ForwardSpec,
} from "./sshForward.js";

// --- Types ---

export interface SSHConnectionConfig {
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
}

export interface SSHProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authMethod: "password" | "key" | "agent";
  privateKeyPath?: string;
  saveCredentials?: boolean;
  savedPassword?: string;    // only stored if saveCredentials is true
  savedPassphrase?: string;  // only stored if saveCredentials is true
  fingerprint?: string;
  lastConnected?: number;
  forwards?: ForwardSpec[];
}

// --- PtyLike interface for SSH sessions ---
// Matches the subset of node-pty.IPty used by terminal.ts

interface Disposable {
  dispose(): void;
}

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

// --- SSH Session ---

let nextSyntheticPid = -1000;

export class SSHSession implements PtyLike {
  pid: number;
  private client: Client;
  private channel: ClientChannel | null = null;
  private dataListeners: ((data: string) => void)[] = [];
  // The first output can arrive with the answer that opens the shell, before anyone listens.
  private unheard = "";
  private exitListeners: ((info: { exitCode: number }) => void)[] = [];
  private _connected = false;
  private config: SSHConnectionConfig;
  private cachedCwd: string | null = null;
  private cachedSystemInfo: { platform: string; arch: string; shell: string; release: string } | null = null;

  constructor() {
    this.pid = nextSyntheticPid--;
    this.client = new Client();
    this.config = {} as SSHConnectionConfig;
  }

  get connected() { return this._connected; }
  get sshClient() { return this.client; }
  /** Gives up at once, also while the host has not answered yet. */
  abandon() { this.client.destroy(); }

  async connect(config: SSHConnectionConfig, cols: number, rows: number): Promise<void> {
    this.config = config;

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

    // Auth method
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
          (err, stream) => {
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
              for (const listener of this.exitListeners) {
                listener({ exitCode: 0 });
              }
            });

            resolve();
          },
        );
      });

      this.client.on("error", (err) => {
        clearTimeout(timeout);
        this._connected = false;
        reject(new Error(trust.error() || friendlySSHError(err, config)));
      });

      this.client.on("close", () => {
        clearTimeout(timeout);
        reject(new Error(trust.error() || "SSH connection closed before the shell opened."));
        this._connected = false;
        for (const listener of this.exitListeners) {
          listener({ exitCode: 0 });
        }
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
    if (this.channel) {
      this.channel.write(data);
    }
  }

  resize(cols: number, rows: number): void {
    if (this.channel) {
      this.channel.setWindow(rows, cols, rows * 16, cols * 8);
    }
  }

  kill(): void {
    if (this.channel) {
      try { this.channel.close(); } catch { /* ignore */ }
    }
    try { this.client.end(); } catch { /* ignore */ }
    this._connected = false;
  }

  /** Execute a command over SSH and return stdout/stderr. Uses client.exec(), not the shell channel. */
  async exec(command: string, timeout = 30000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("SSH exec timed out"));
      }, timeout);

      this.client.exec(command, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          reject(err);
          return;
        }

        let stdout = "";
        let stderr = "";

        stream.on("data", (data: Buffer) => {
          stdout += data.toString("utf-8");
        });

        stream.stderr.on("data", (data: Buffer) => {
          stderr += data.toString("utf-8");
        });

        stream.on("close", (code: number) => {
          clearTimeout(timer);
          resolve({ stdout, stderr, exitCode: code ?? 0 });
        });
      });
    });
  }

  /** Get remote CWD by running pwd in the interactive shell and capturing output. */
  async getCwd(): Promise<string | null> {
    try {
      const result = await this.exec("pwd", 5000);
      const cwd = result.stdout.trim();
      if (cwd) {
        this.cachedCwd = cwd;
        return cwd;
      }
      return this.cachedCwd;
    } catch {
      return this.cachedCwd;
    }
  }

  /** Get remote system info (cached after first call). */
  async getSystemInfo(): Promise<{ platform: string; arch: string; shell: string; release: string }> {
    if (this.cachedSystemInfo) return this.cachedSystemInfo;
    try {
      const [platformResult, archResult, shellResult, releaseResult] = await Promise.all([
        this.exec("uname -s", 5000),
        this.exec("uname -m", 5000),
        this.exec("echo $SHELL", 5000),
        this.exec("uname -r", 5000),
      ]);
      this.cachedSystemInfo = {
        platform: platformResult.stdout.trim().toLowerCase() || "linux",
        arch: archResult.stdout.trim() || "unknown",
        shell: path.basename(shellResult.stdout.trim() || "bash"),
        release: releaseResult.stdout.trim() || "unknown",
      };
      return this.cachedSystemInfo;
    } catch {
      return { platform: "linux", arch: "unknown", shell: "bash", release: "unknown" };
    }
  }

  /** Get completions over SSH using compgen. */
  async getCompletions(prefix: string): Promise<string[]> {
    try {
      const parts = prefix.trim().split(/\s+/);
      const safeWord = (parts.length <= 1 ? (parts[0] || "") : parts[parts.length - 1]).replace(/"/g, '\\"');
      const compType = parts.length <= 1 ? "-abck" : "-df";
      const cmd = `bash -c 'compgen ${compType} "${safeWord}" 2>/dev/null | sort -u | head -30'`;
      const result = await this.exec(cmd, 5000);
      const results = result.stdout.trim().split("\n").filter(Boolean);
      return [...new Set(results)].sort((a, b) => a.length - b.length).slice(0, 15);
    } catch {
      return [];
    }
  }

  /** Check if a command exists on the remote. */
  async checkCommand(command: string): Promise<boolean> {
    try {
      const result = await this.exec(`which ${command}`, 5000);
      return result.exitCode === 0;
    } catch {
      return false;
    }
  }
}

// --- SSH Session Tracking ---

// Set of session IDs that are SSH (vs local PTY)
export const sshSessionIds = new Set<string>();

// Map of session ID → SSHSession instance (for SSH-specific operations)
export const sshSessions = new Map<string, SSHSession>();

// Still connecting, so that disconnectSession can cancel them.
const connecting = new Map<string, SSHSession>();

// sessionId → SSH profile id (forwards are remembered per profile) and the
// owning client's latest event pusher (updated on every forward call).
const sshSessionProfiles = new Map<string, string>();
const forwardPushers = new Map<string, EventPusher>();
const forwardManager = new ForwardManager((sessionId, forwards: ForwardRecord[]) => {
  forwardPushers.get(sessionId)?.("ssh.forwardsChanged", { sessionId, forwards });
});

// Off in SSH-only (gateway) mode: listeners and -R targets would sit on the
// gateway host's own loopback, shared by every user.
let forwardingEnabled = true;

export function disableForwarding(): void {
  forwardingEnabled = false;
}

/** After a WebSocket reconnect, send forward changes to the client's new socket. */
export function updateClientForwardPushers(clientId: string, pushEvent: EventPusher, ownerMap: Map<string, string>): void {
  for (const [sessionId, owner] of ownerMap) {
    if (owner === clientId && sshSessionIds.has(sessionId)) forwardPushers.set(sessionId, pushEvent);
  }
}

// --- SSH Profile Persistence ---

function getProfilesPath(): string {
  const homeDir = os.homedir();
  const tronDir = path.join(homeDir, ".tron");
  if (!fs.existsSync(tronDir)) {
    fs.mkdirSync(tronDir, { recursive: true });
  }
  return path.join(tronDir, "ssh-profiles.json");
}

export function readProfiles(): SSHProfile[] {
  try {
    const filePath = getProfilesPath();
    if (!fs.existsSync(filePath)) return [];
    const data = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(data);
  } catch {
    return [];
  }
}

/** Profile saves from a client — keeps remembered forwards the client didn't send. */
export function writeClientProfiles(profiles: SSHProfile[]): boolean {
  return writeProfiles(preserveProfileForwards(readProfiles(), profiles));
}

export function writeProfiles(profiles: SSHProfile[]): boolean {
  try {
    const filePath = getProfilesPath();
    fs.writeFileSync(filePath, JSON.stringify(profiles, null, 2), { encoding: "utf-8", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Run a profile's remembered forwards on one of the owning client's live
 * sessions (the newest) — once per profile, so splits and duplicate tabs don't
 * each grab a port. Called on connect and when a session ends (hand-over).
 */
function applyRememberedForwards(profileId: string, clientId: string, ownerMap?: Map<string, string>): void {
  if (!forwardingEnabled) return;
  const specs = readProfiles().find((p) => p.id === profileId)?.forwards || [];
  if (!specs.length) return;
  const live = [...sshSessionProfiles]
    .filter(([sid, pid]) => pid === profileId && sshSessions.has(sid) && (!ownerMap || ownerMap.get(sid) === clientId))
    .map(([sid]) => sid);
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

export async function addForward(
  data: { sessionId: string; persist?: boolean } & Record<string, unknown>,
  pushEvent: EventPusher,
): Promise<ForwardRecord> {
  if (!forwardingEnabled) throw new Error("Port forwarding is not available in SSH-only mode");
  const session = sshSessions.get(data?.sessionId);
  if (!session) throw new Error("Not an active SSH session");
  const spec = validateForwardSpec(data);
  if (typeof spec === "string") throw new Error(spec);
  forwardPushers.set(data.sessionId, pushEvent);
  const record = await forwardManager.add(data.sessionId, session.sshClient, spec, { persist: data.persist });
  if (data.persist && record.status === "active") {
    const saved = toPersistedSpec(record);
    updateProfileForwards(data.sessionId, (list) => [...list.filter((f) => !sameForwardSpec(f, saved)), saved]);
  }
  return record;
}

export function removeForward(data: { sessionId: string; id: string }, pushEvent: EventPusher): boolean {
  const record = forwardManager.list(data?.sessionId).find((f) => f.id === data?.id);
  if (!record) return false;
  forwardPushers.set(data.sessionId, pushEvent);
  if (record.persist) {
    const saved = toPersistedSpec(record);
    updateProfileForwards(data.sessionId, (list) => list.filter((f) => !sameForwardSpec(f, saved)));
  }
  return forwardManager.remove(data.sessionId, data.id);
}

export function listForwards(sessionId: string): ForwardRecord[] {
  return forwardManager.list(sessionId);
}

// --- SSH Session Creation & Management ---

export async function createSSHSession(
  config: SSHConnectionConfig & { cols?: number; rows?: number; sessionId?: string },
  clientId: string,
  pushEvent: EventPusher,
  sessionMap: Map<string, PtyLike>,
  historyMap: Map<string, string>,
  ownerMap?: Map<string, string>,
): Promise<{ sessionId: string; reconnected?: boolean }> {
  if (config.sessionId && sessionMap.has(config.sessionId)) {
    const id = config.sessionId;
    if (ownerMap?.get(id) !== clientId || sshSessionProfiles.get(id) !== config.id)
      throw new Error("This SSH session belongs to another client or profile.");
    if (sshSessions.get(id)?.connected) {
      forwardPushers.set(id, pushEvent);
      return { sessionId: id, reconnected: true };
    }
  }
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

  // Register in tracking maps
  sshSessionIds.add(sessionId);
  sshSessions.set(sessionId, session);
  sshSessionProfiles.set(sessionId, config.id);
  forwardPushers.set(sessionId, pushEvent);

  // Store in same session map as local PTY (PtyLike duck type)
  sessionMap.set(sessionId, session as PtyLike);
  historyMap.set(sessionId, historyMap.get(sessionId) ?? "");
  if (ownerMap) ownerMap.set(sessionId, clientId);

  // Wire up data/exit events — route through display buffer for sentinel stripping
  session.onData((data) => {
    if (sshSessions.get(sessionId) !== session) return;
    const currentHistory = historyMap.get(sessionId) || "";
    if (currentHistory.length < 100000) {
      historyMap.set(sessionId, currentHistory + data);
    } else {
      historyMap.set(sessionId, currentHistory.slice(-80000) + data);
    }
    pushSessionData(sessionId, data, forwardPushers.get(sessionId) || pushEvent);
  });

  session.onExit(() => {
    if (sshSessions.get(sessionId) !== session) return; // replaced by an in-place reconnect
    const current = forwardPushers.get(sessionId) || pushEvent;
    current("terminal.exit", { id: sessionId, exitCode: 0 });
    current("ssh.statusChange", { sessionId, status: "disconnected" });
    forwardManager.closeSession(sessionId);
    sessionMap.delete(sessionId);
    historyMap.delete(sessionId);
    sshSessionIds.delete(sessionId);
    sshSessions.delete(sessionId);
    sshSessionProfiles.delete(sessionId);
    forwardPushers.delete(sessionId);
    if (ownerMap) ownerMap.delete(sessionId);
    applyRememberedForwards(config.id, clientId, ownerMap);
  });

  // Save profile if requested
  const profiles = readProfiles();
  const existingIdx = profiles.findIndex((p) => p.id === config.id);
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
    if (existingIdx >= 0) {
      profiles[existingIdx] = profile;
    } else {
      profiles.push(profile);
    }
    writeProfiles(profiles);
  }

  pushEvent("ssh.statusChange", { sessionId, status: "connected" });

  applyRememberedForwards(config.id, clientId, ownerMap);

  return { sessionId };
}

export async function testConnection(
  config: Omit<SSHConnectionConfig, "id" | "name">,
): Promise<{ success: boolean; error?: string }> {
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
    if (config.passphrase) {
      connectConfig.passphrase = config.passphrase;
    }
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

    client.on("error", (err) => {
      clearTimeout(timeout);
      resolve({ success: false, error: trust.error() || err.message });
    });

    client.connect(connectConfig);
  });
}

export function disconnectSession(sessionId: string): boolean {
  connecting.get(sessionId)?.abandon();
  const session = sshSessions.get(sessionId);
  if (!session) return false;
  session.kill();
  return true;
}

/** Clean up all SSH sessions owned by a client. */
export function cleanupClientSSHSessions(
  clientId: string,
  ownerMap: Map<string, string>,
) {
  for (const [sessionId, owner] of ownerMap.entries()) {
    if (owner === clientId && sshSessionIds.has(sessionId)) {
      disconnectSession(sessionId);
    }
  }
}

/** Clean up all SSH sessions. */
export function cleanupAllSSHSessions() {
  for (const sessionId of sshSessions.keys()) forwardManager.closeSession(sessionId);
  for (const [, session] of sshSessions) {
    try { session.kill(); } catch { /* ignore */ }
  }
  sshSessions.clear();
  sshSessionIds.clear();
}
