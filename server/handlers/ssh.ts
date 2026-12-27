import connections from "../../shared/connections.cjs";
import { randomUUID } from "crypto";
import { tryToSignIn } from "../../shared/sshAuth.cjs";
import { SSHSession } from "../../shared/sshSession.cjs";
import type { HistoryStore } from "../../shared/sessionHistory.cjs";
import { EventPusher, farAgents, follow, forgetOutput, openOutput } from "./terminal.js";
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
import { keptFile } from "../storage.js";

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
  /** The app has it as well, see `handOver`. */
  adopted?: true;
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

const savedProfiles = keptFile<SSHProfile[]>("ssh-profiles.json");

/** Without their passwords, which only the page asks for. */
const readProfiles = () => savedProfiles.peek() ?? [];

export const readClientProfiles = async () => (await savedProfiles.read()) ?? [];

/** Gives the app what was saved here, once. Here it stays, for a server that somebody starts without the app. */
export async function handOver(give: (machines: SSHProfile[]) => Promise<unknown>) {
  const own = (await readClientProfiles()).filter(({ adopted }) => !adopted);
  if (!own.length) return;
  await give(own);
  await savedProfiles.update((profiles = []) => profiles.map((profile) => ({ ...profile, adopted: true })));
}

/** Profile saves from a client — keeps remembered forwards the client didn't send. */
export const writeClientProfiles = (profiles: SSHProfile[]) =>
  savedProfiles.update((existing = []) => preserveProfileForwards(existing, profiles));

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
    .filter(([sid, pid]) => pid === profileId && sshSessions.get(sid)?.connected && (!ownerMap || ownerMap.get(sid) === clientId))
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
  void savedProfiles.update((profiles = []) =>
    profiles.map((p) => (p.id === profileId ? { ...p, forwards: update(p.forwards || []) } : p)));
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
  config: SSHConnectionConfig & { cols?: number; rows?: number; sessionId?: string; cwd?: string },
  clientId: string,
  pushEvent: EventPusher,
  sessionMap: Map<string, unknown>,
  histories: HistoryStore,
  ownerMap?: Map<string, string>,
  /** Whether the shell goes on when its connection is gone. */
  outlives = true,
): Promise<{ sessionId: string; reconnected?: boolean; isNew?: boolean; goesOn?: boolean }> {
  const sessionId = config.sessionId || `ssh-${randomUUID()}`;
  const known = sshSessions.get(sessionId);
  if (known) {
    if (ownerMap?.get(sessionId) !== clientId || sshSessionProfiles.get(sessionId) !== config.id)
      throw new Error("This SSH session belongs to another client or profile.");
    if (known.connected) {
      forwardPushers.set(sessionId, pushEvent);
      return { sessionId, reconnected: true };
    }
  }
  // Where a lost connection has left a shell behind, this one leads back to it.
  const session = known?.isAway ? known : new SSHSession();

  connecting.set(sessionId, session);
  const { isNew, goesOn } = await session
    .connect(config, config.cols || 80, config.rows || 30, { profiles: readProfiles(), keepAs: outlives ? sessionId : undefined, token: farAgents.token(sessionId) })
    .finally(() => connecting.delete(sessionId));

  // Reconnecting a pane in place: retire whatever is still registered under its id
  if (known && known !== session) {
    forwardManager.closeSession(sessionId);
    known.kill();
  }

  forwardPushers.set(sessionId, pushEvent);
  if (!goesOn) {
    sshSessionIds.add(sessionId);
    sshSessions.set(sessionId, session);
    sshSessionProfiles.set(sessionId, config.id);

    // Among the local shells, which it looks like
    sessionMap.set(sessionId, session);
    // A new shell goes on below the earlier output. One that was there before says that again.
    if (!isNew) forgetOutput(sessionId);
    follow(sessionId, session);
    histories.open(sessionId, false);
    if (ownerMap) ownerMap.set(sessionId, clientId);

    const push: EventPusher = (channel, data) => (forwardPushers.get(sessionId) || pushEvent)(channel, data);
    const output = openOutput(sessionId, session, (data, at) => push("terminal.incomingData", { id: sessionId, data, at }));

    session.onExit(({ lost, goesOn }) => {
      if (sshSessions.get(sessionId) !== session) return; // replaced by an in-place reconnect
      forwardManager.closeSession(sessionId);
      if (goesOn) {
        push("ssh.statusChange", { sessionId, status: "disconnected", lost, goesOn });
        return applyRememberedForwards(config.id, clientId, ownerMap);
      }
      output.end();
      push("terminal.exit", { id: sessionId, exitCode: 0 });
      push("ssh.statusChange", { sessionId, status: "disconnected", lost });
      sessionMap.delete(sessionId);
      histories.close(sessionId);
      follow(sessionId, null);
      sshSessionIds.delete(sessionId);
      sshSessions.delete(sessionId);
      sshSessionProfiles.delete(sessionId);
      forwardPushers.delete(sessionId);
      if (ownerMap) ownerMap.delete(sessionId);
      applyRememberedForwards(config.id, clientId, ownerMap);
    });
  }

  // Save profile if requested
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
    void savedProfiles.update((profiles = []) => {
      const [kept] = preserveProfileForwards(profiles, [profile]);
      return profiles.some((p) => p.id === kept.id) ? profiles.map((p) => (p.id === kept.id ? kept : p)) : [...profiles, kept];
    });
  }

  pushEvent("ssh.statusChange", { sessionId, status: "connected" });

  applyRememberedForwards(config.id, clientId, ownerMap);

  return { sessionId, isNew, goesOn };
}

export async function testConnection(config: Omit<SSHConnectionConfig, "id" | "name">): Promise<{ success: boolean; error?: string }> {
  return tryToSignIn(config, connections.verify(config, readProfiles()));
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

/** Asleep, a connection can die without a word. After waking up, each one is asked at once. */
export function checkSSHSessions(within: number) {
  for (const session of sshSessions.values()) session.check(within);
}

/** The server ends. Shells that can do without it go on. */
export function cleanupAllSSHSessions() {
  for (const sessionId of sshSessions.keys()) forwardManager.closeSession(sessionId);
  for (const session of sshSessions.values()) session.leave();
  sshSessions.clear();
  sshSessionIds.clear();
}
