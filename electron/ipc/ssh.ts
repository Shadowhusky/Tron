import connections from "../../shared/connections.cjs";
import { ipcMain, BrowserWindow, app } from "electron";
import { lendMachine, withChanges, withSecrets, type Changes } from "../../shared/lentMachines.cjs";
import { tryToSignIn } from "../../shared/sshAuth.cjs";
import { SSHSession } from "../../shared/sshSession.cjs";
import { readSettings } from "./config";
import { farAgents, follow, forgetOutput, openOutput } from "./terminal";
import { keptFile } from "../storage";
import { power } from "../power";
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
import { randomUUID } from "crypto";
import path from "path";
import os from "os";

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
  cols?: number;
  rows?: number;
  sessionId?: string;
  cwd?: string;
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
  savedPassword?: string;
  savedPassphrase?: string;
  fingerprint?: string;
  lastConnected?: number;
  forwards?: ForwardSpec[];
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

type AskedForward = { sessionId: string; persist?: boolean } & Record<string, unknown>;
export async function addForward(data: AskedForward): Promise<ForwardRecord> {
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
}

// --- Profile Persistence ---

let file: ReturnType<typeof keptFile<SSHProfile[]>> | undefined;
const savedProfiles = () => (file ??= keptFile(path.join(app.getPath("userData"), "ssh-profiles", "profiles.json")));

/** Without their passwords, which only the page asks for. */
const readProfiles = () => savedProfiles().peek() ?? [];
const saved = async () => (await savedProfiles().read()) ?? [];

/** Every change goes through here, for the page and devices show the list as well. */
async function change(update: (profiles: SSHProfile[]) => SSHProfile[]) {
  const done = await savedProfiles().update((profiles = []) => update(profiles));
  machines.onChange();
  return done;
}

/** For devices, see shared/lentMachines.cjs. */
export const machines = {
  onChange: () => {},
  lent: async () => {
    const colours = ((await readSettings())?.machineColours ?? {}) as Record<string, string>;
    return (await saved()).map((machine) => lendMachine(machine, colours[`ssh:${machine.id}`]));
  },
  withSecrets: async (machine: SSHConnectionConfig) => withSecrets(machine, await saved()),
  change: (changes: Changes<SSHProfile>) => change((profiles) => withChanges(profiles, changes)),
  giveUp: (sessionId: string) => connecting.get(sessionId)?.abandon(),
};

/**
 * Run a profile's remembered forwards on one of its live sessions (the newest)
 * — once per profile, so splits and duplicate tabs don't each grab a port.
 * Called on connect and when a session ends, which hands the forwards over.
 */
function applyRememberedForwards(profileId: string): void {
  const specs = readProfiles().find((p) => p.id === profileId)?.forwards || [];
  if (!specs.length) return;
  const live = [...sshSessionProfiles].filter(([sid, pid]) => pid === profileId && sshSessions.get(sid)?.connected).map(([sid]) => sid);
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
  void change((profiles) => profiles.map((p) => (p.id === profileId ? { ...p, forwards: update(p.forwards || []) } : p)));
}

/** Whether shells go on when their connection is gone. */
async function outlives() {
  const settings = await Promise.resolve(readSettings()).catch(() => undefined);
  return settings?.keepRemoteShells !== false;
}

/** Asleep, a connection can die without a word. After waking up, each one is asked at once. */
function checkSSHSessions() {
  for (const session of sshSessions.values()) session.check(5000);
}

// --- Register IPC Handlers ---

export function registerSSHHandlers(
  getMainWindow: () => BrowserWindow | null,
  getSessions: () => Map<string, any>,
) {
  emitForwards = (sessionId, forwards) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send("ssh.forwardsChanged", { sessionId, forwards });
  };

  power.on("wake", checkSSHSessions);
  ipcMain.handle("connections.discover", (_, data) => connections.discover(data.source, data.refresh));
  ipcMain.handle("connections.reach", (_, config) => connections.reach(config));
  ipcMain.handle("ssh.inspectHost", (_, config) => connections.inspectHost(config));
  ipcMain.handle("ssh.chooseKey", async () => {
    const { dialog } = await import("electron");
    const result = await dialog.showOpenDialog({ title: "Choose SSH private key", defaultPath: path.join(os.homedir(), ".ssh"), properties: ["openFile","showHiddenFiles"] });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle("ssh.connect", async (_event, config: SSHConnectionConfig) => {
    const sessionId = config.sessionId || `ssh-${randomUUID()}`;
    // Where a lost connection has left a shell behind, this one leads back to it.
    const known = sshSessions.get(sessionId);
    const session = known?.isAway ? known : new SSHSession();

    connecting.set(sessionId, session);
    const { isNew, goesOn } = await session
      .connect(config, config.cols || 80, config.rows || 30, { profiles: readProfiles(), keepAs: (await outlives()) ? sessionId : undefined, token: farAgents.token(sessionId) })
      .finally(() => connecting.delete(sessionId));

    // Reconnecting a pane in place: retire whatever is still registered under its id
    if (known && known !== session) {
      forwardManager.closeSession(sessionId);
      known.kill();
    }

    const mainWindow = getMainWindow();

    if (!goesOn) {
      sshSessionIds.add(sessionId);
      sshSessions.set(sessionId, session);
      sshSessionProfiles.set(sessionId, config.id);

      const sessions = getSessions();
      sessions.set(sessionId, session);
      // A new shell goes on below the pane's earlier output. One that was there before says that again.
      if (!isNew) forgetOutput(sessionId);
      follow(sessionId, session);
      const output = openOutput(sessionId, session, (data, at) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("terminal.incomingData", { id: sessionId, data, at });
        }
      });

      session.onExit(({ lost, goesOn }) => {
        if (sshSessions.get(sessionId) !== session) return; // replaced by an in-place reconnect
        forwardManager.closeSession(sessionId);
        if (goesOn) {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("ssh.statusChange", { sessionId, status: "disconnected", lost, goesOn });
          return applyRememberedForwards(config.id);
        }
        output.end();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("terminal.exit", { id: sessionId, exitCode: 0 });
          mainWindow.webContents.send("ssh.statusChange", { sessionId, status: "disconnected", lost });
        }
        sessions.delete(sessionId);
        // History is kept: the pane outlives the drop, an in-place reconnect
        // continues it, and terminal.close clears it.
        sshSessionIds.delete(sessionId);
        sshSessions.delete(sessionId);
        sshSessionProfiles.delete(sessionId);
        follow(sessionId, null);
        applyRememberedForwards(config.id);
      });
    }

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
      };
      void change((profiles) => {
        const [kept] = preserveProfileForwards(profiles, [profile]);
        return profiles.some((p) => p.id === kept.id) ? profiles.map((p) => (p.id === kept.id ? kept : p)) : [...profiles, kept];
      });
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("ssh.statusChange", { sessionId, status: "connected" });
    }

    applyRememberedForwards(config.id);

    return { sessionId, isNew, goesOn };
  });

  ipcMain.handle("ssh.forward.add", (_event, data: AskedForward) => addForward(data));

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

  ipcMain.handle("ssh.testConnection", (_event, config: SSHConnectionConfig) =>
    tryToSignIn(config, connections.verify(config, readProfiles())));

  ipcMain.handle("ssh.disconnect", (_event, sessionId: string) => {
    connecting.get(sessionId)?.abandon();
    const session = sshSessions.get(sessionId);
    if (!session) return false;
    session.kill();
    return true;
  });

  void savedProfiles().read().catch(() => {});
  ipcMain.handle("ssh.profiles.read", saved);

  ipcMain.handle("ssh.profiles.write", (_event, profiles: SSHProfile[]) => change((existing) => preserveProfileForwards(existing, profiles)));
}

/** Tron ends. Shells that can do without it go on. */
export function cleanupAllSSHSessions() {
  for (const sessionId of sshSessions.keys()) forwardManager.closeSession(sessionId);
  for (const session of sshSessions.values()) session.leave();
  sshSessions.clear();
  sshSessionIds.clear();
}
