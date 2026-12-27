import os from "os";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { sshSessionIds, sshSessions } from "./ssh.js";
import { Comebacks } from "../../shared/comebacks.cjs";
import { FarAgents } from "../../shared/farAgents.cjs";
import { PAST, PastConversations, type PartOf, type Wanted } from "../../shared/pastConversations.cjs";
import { GoesOn, type Waiting } from "../../shared/goesOn.cjs";
import { Transcripts, type Have } from "../../shared/transcript.cjs";
import shellIntegration from "../../shared/shellIntegration.cjs";
import { readableHistory, stripOscSequences, stripSentinels } from "../../shared/execOutput.cjs";
import type { Pausable } from "../../shared/outputBrake.cjs";
import type { Ended } from "../../shared/programSays.cjs";
import { HistoryStore } from "../../shared/sessionHistory.cjs";
import { drawingOf, historyToDraw, lastWords, missedSince, SessionOutput, type Resizable } from "../../shared/sessionOutput.cjs";
import { lookUpFolder, programIn, ShellFolder } from "../../shared/shellFolder.cjs";
import * as shellStart from "../../shared/shellStart.cjs";
import * as shellWords from "../../shared/shellWords.cjs";
import type { SSHSession } from "../../shared/sshSession.cjs";
import { consoleBuild, endShells, startShell } from "../../shared/startShell.cjs";
import { renewAgentSkill } from "../../shared/agentSkill.cjs";
import { withCommand, writeCommand } from "../../shared/commandFile.cjs";
import { TronCommand, type CommandAnswer, type Step } from "../../shared/tronCommand.cjs";
import { HandOver, TypedWhole } from "../../shared/typedWhole.cjs";
import { VisibleCommands } from "../../shared/visibleCommands.cjs";

// Conditional node-pty import — gateway deployments may not have the native module
let pty: typeof import("node-pty") | null = null;
try {
  pty = await import("node-pty");
} catch {
  // node-pty not available (expected in gateway mode)
}

type IPty = import("node-pty").IPty;

const sessions = new Map<string, IPty>();
const histories = new HistoryStore(() => path.join(os.homedir(), ".tron", "terminal-history"));
const outputs = new Map<string, SessionOutput>();
const folders = new Map<string, ShellFolder>();
const sessionOf = (id: string) => {
  const shell = sessions.get(id);
  return shell && { shell, type: (data: string) => writeToSession(id, data, true), output: outputs.get(id), prompt: folders.get(id) };
};
const comebacks = new Comebacks(() => path.join(os.homedir(), ".tron", "comebacks.json"), sessionOf);
/** What agents at the other end of an SSH connection have said of themselves. */
export const farAgents = new FarAgents(() => path.join(os.homedir(), ".tron", "far-agents.json"));
const tronCommand = new TronCommand(sessionOf, (step, ask) => sessionPushEvents.get(ask.id)?.(`command.${step}`, ask));
/** Only the client that has the session decides about it. */
export function answerCommand(clientId: string, step: Step, answer: CommandAnswer) {
  if (sessionOwners.get(answer.id) === clientId) tronCommand.hear(step, answer);
}
/** The `tron` command for the shells. */
const commandFolder = path.join(os.homedir(), ".tron", "bin");
let isCommandWritten = false;
function withTronCommand(env: Record<string, string>) {
  if (!isCommandWritten) {
    isCommandWritten = true;
    try {
      writeCommand(commandFolder);
    } catch (error) {
      console.error("[Tron Web] The tron command could not be written:", error);
    }
    void renewAgentSkill().catch((error) => console.error("[Tron Web] The skill for agents could not be renewed:", error));
  }
  return withCommand(env, commandFolder);
}
// Track which WS client owns each session
const sessionOwners = new Map<string, string>();
// Current pushEvent per session — updated on reconnect so onData uses fresh WS
const sessionPushEvents = new Map<string, EventPusher>();
// Creation order for FIFO eviction when max sessions exceeded
const sessionCreationOrder: string[] = [];
const MAX_SESSIONS = 20;

histories.tidy();
process.on("exit", () => histories.saveAll());

export type EventPusher = (channel: string, data: any) => void;

let cutConnection: (clientId: string) => void = () => {};

/** Called with a client that has not drawn anything for so long that its connection must be dead. */
export function onSilentClient(cut: (clientId: string) => void) {
  cutConnection = cut;
}

/** Listens to what a shell on another computer says of itself, when it is one that Tron has started there. Null when it has ended. */
export function follow(sessionId: string, session: SSHSession | null) {
  const shell = session?.shellThere;
  if (shell) folders.set(sessionId, new ShellFolder(shell.pid, () => session!.getCwd(), { tells: shell.tells }));
  else folders.delete(sessionId);
  if (!session) farAgents.ended(sessionId);
}

/** Nothing that a session has shown counts any more. */
export function forgetOutput(sessionId: string) {
  closeOutput(sessionId);
  histories.remove(sessionId);
}

/** Everything a shell prints, here or over SSH, is kept for later and sent to the page. */
export function openOutput(
  sessionId: string,
  shell: Pausable & Resizable & { onData(listener: (data: string) => void): unknown },
  send: (data: string, at: number) => void,
  windows?: number,
): SessionOutput {
  const left = outputs.get(sessionId)?.left() ?? histories.saved(sessionId);
  closeOutput(sessionId);
  const output = new SessionOutput(shell, send, { onGone: (clientId) => cutConnection(clientId), left, windows });
  outputs.set(sessionId, output);
  histories.keepPicture(sessionId, () => output.left());
  shell.onData((data) => {
    if (outputs.get(sessionId) !== output) return;
    const complete = histories.add(sessionId, data);
    folders.get(sessionId)?.printed(complete);
    const isNews = output.says.hear(complete);
    if (sshSessionIds.has(sessionId)) farAgents.hear(sessionId, complete);
    else comebacks.hear(sessionId, complete, isNews);
    if (isNews) {
      const ended = output.says.takeEnded();
      if (ended) news?.ended(sessionId, ended);
      news?.heard(sessionId, output.says.agent);
    }
    output.push(data);
  });
  return output;
}

interface News {
  /** What the agent in this session says it does, null once the prompt is back. */
  heard(sessionId: string, agent: SessionOutput["says"]["agent"]): void;
  /** A long command is over. */
  ended(sessionId: string, command: Ended): void;
  closed(sessionId: string): void;
}
let news: News | undefined;
export function onNews(listener: News) {
  news = listener;
}

function closeOutput(sessionId: string) {
  news?.closed(sessionId);
  const output = outputs.get(sessionId);
  output?.end();
  output?.picture.dispose();
  outputs.delete(sessionId);
}

/** A client has drawn the output of a session up to `at`, or with `null` does not show it any more. */
export function confirmOutput(clientId: string, sessionId: string, at: number | null) {
  // Only the owner gets the output, so nobody else can be waited for.
  if (sessionOwners.get(sessionId) !== clientId) return;
  const brake = outputs.get(sessionId)?.brake;
  if (at === null) brake?.forget(clientId);
  else brake?.confirm(clientId, at);
}

/** No shell waits for this client any more: its page was loaded again or its connection is gone. */
export function forgetClient(clientId: string) {
  for (const { brake } of outputs.values()) brake.forget(clientId);
}

export function getSessions() {
  return sessions;
}

export function getSessionOwners() {
  return sessionOwners;
}

export function getSessionHistory() {
  return histories;
}

/** Update pushEvent for all sessions owned by this client (called on WebSocket reconnect). */
export function updateClientPushEvent(clientId: string, pushEvent: EventPusher) {
  for (const [sessionId, owner] of sessionOwners.entries()) {
    if (owner === clientId && sessions.has(sessionId)) {
      sessionPushEvents.set(sessionId, pushEvent);
    }
  }
}

export function cleanupClientSessions(clientId: string) {
  for (const [sessionId, owner] of sessionOwners.entries()) {
    if (owner === clientId) {
      const session = sessions.get(sessionId);
      if (session) {
        // The file stays, in case the client comes back after all
        histories.close(sessionId);
        comebacks.stopped(sessionId);
        folders.delete(sessionId);
        session.kill();
        sessions.delete(sessionId);
        sessionPushEvents.delete(sessionId);
        const idx = sessionCreationOrder.indexOf(sessionId);
        if (idx !== -1) sessionCreationOrder.splice(idx, 1);
      }
      closeOutput(sessionId);
      sessionOwners.delete(sessionId);
    }
  }
}

/** The shells end with the server. For the pages that is a server they wait for, and no shell that has ended. */
let isEnding = false;

/** Kill all tracked child processes and PTY sessions. Persists history to disk first. */
export async function cleanupAllServerSessions() {
  isEnding = true;
  await Promise.all([comebacks.finish(), limits.agents.stop()]);
  histories.closeAll();

  shellWords.stopHidden();

  const shells = [...sessions.values()];
  for (const id of sessions.keys()) {
    comebacks.stopped(id);
    closeOutput(id);
  }
  sessions.clear();
  folders.clear();
  sessionOwners.clear();
  sessionPushEvents.clear();
  sessionCreationOrder.length = 0;
  tronCommand.close();
  await endShells(shells);
}

export function sessionExists(sessionId: string): boolean {
  if (sshSessionIds.has(sessionId)) {
    return sshSessions.get(sessionId)?.connected === true;
  }
  return sessions.has(sessionId);
}

/** The program that has the terminal, or null when nobody can tell. */
export const foreground = (sessionId: string): string | null =>
  sshSessionIds.has(sessionId) ? null : programIn(sessions.get(sessionId));

export const atPrompt = (sessionId: string) => shellStart.atPrompt(outputs.get(sessionId), folders.get(sessionId));

export function createSession(
  { cols, rows, cwd, newId, reconnectId = newId, of, comesBack }: { cols?: number; rows?: number; cwd?: string; newId?: string; reconnectId?: string; of?: string; comesBack?: boolean },
  clientId: string,
  pushEvent: EventPusher
): { sessionId: string; reconnected: boolean; cwd?: string } {
  if (!pty) {
    throw new Error("Local terminals not available (node-pty not loaded)");
  }

  // Reconnect to existing PTY — do NOT resize here. The renderer's Terminal
  // component will send the correct dimensions after mounting and registering
  // its data listener. Resizing now would trigger SIGWINCH → TUI redraw
  // before the renderer can capture the output.
  if (reconnectId && sessions.has(reconnectId)) {
    const before = sessionOwners.get(reconnectId);
    if (before && before !== clientId) outputs.get(reconnectId)?.brake.forget(before);
    sessionOwners.set(reconnectId, clientId);
    // Update pushEvent so onData sends to the new WebSocket connection
    sessionPushEvents.set(reconnectId, pushEvent);
    return { sessionId: reconnectId, reconnected: true };
  }

  const { shell, args: shellArgs } = shellIntegration.detectShell();
  // Reuse old session ID when reconnecting after server restart (matches Electron behavior)
  const sessionId = reconnectId || randomUUID();

  // Evict oldest sessions if at capacity (FIFO — first created, first killed)
  while (sessions.size >= MAX_SESSIONS && sessionCreationOrder.length > 0) {
    const oldest = sessionCreationOrder.shift()!;
    const oldPty = sessions.get(oldest);
    if (oldPty) {
      histories.close(oldest);
      comebacks.stopped(oldest);
      closeOutput(oldest);
      folders.delete(oldest);
      try { oldPty.kill(); } catch { /* already dead */ }
      sessions.delete(oldest);
      sessionOwners.delete(oldest);
      sessionPushEvents.delete(oldest);
    }
  }

  const { token, folder } = comebacks.begin(sessionId, { kind: shellIntegration.shellKind(shell), of, cwd: cwd || os.homedir(), isWanted: comesBack });
  const safeCwd = folder ?? (cwd || os.homedir());

  // Markers around every command, as in the app: blocks, long-command
  // notifications and block-based context for web-mode sessions.
  const baseEnv = {
    ...process.env,
    ...(os.platform() !== "win32" ? { PROMPT_EOL_MARK: "" } : {}),
  } as Record<string, string>;
  const started = shellIntegration.integrate(shell, shellArgs, withTronCommand(baseEnv), path.join(os.homedir(), ".tron", "shell-init"));
  const ptyProcess = startShell(pty, shell, started.args, { cols: cols || 80, rows: rows || 30, cwd: safeCwd, env: { ...started.env, ...tronCommand.environment(sessionId) }, token });

  histories.open(sessionId);
  folders.set(sessionId, new ShellFolder(ptyProcess.pid, () => lookUpFolder(ptyProcess.pid, () => histories.text(sessionId)), { tells: started.tells, startedIn: safeCwd, powershell: shellIntegration.isPowerShell(shell) }));
  sessionOwners.set(sessionId, clientId);
  sessionPushEvents.set(sessionId, pushEvent);

  // The pushEvent of the session changes when its client connects again.
  const push: EventPusher = (channel, data) => (sessionPushEvents.get(sessionId) || pushEvent)(channel, data);
  const output = openOutput(sessionId, ptyProcess, (data, at) => push("terminal.incomingData", { id: sessionId, data, at }), consoleBuild);

  const startedAt = Date.now();
  ptyProcess.onExit(({ exitCode, signal }) => {
    const current = sessions.get(sessionId);
    if (isEnding || (current && current !== ptyProcess)) return; // its client is back and has a new shell
    if (current) output.push(lastWords({ code: exitCode, startedAt, folder: safeCwd }));
    output.end();
    push("terminal.exit", { id: sessionId, exitCode });
    if (!current) return; // ended by us, and the history file stays
    comebacks.ended(sessionId, !exitCode && !signal);
    tronCommand.ended(sessionId);
    folders.delete(sessionId);
    sessions.delete(sessionId);
    sessionOwners.delete(sessionId);
    sessionPushEvents.delete(sessionId);
    const idx = sessionCreationOrder.indexOf(sessionId);
    if (idx !== -1) sessionCreationOrder.splice(idx, 1);
    // Its place in the page stays, and so does what it showed.
    histories.close(sessionId);
    closeOutput(sessionId);
  });

  sessions.set(sessionId, ptyProcess);
  sessionCreationOrder.push(sessionId);
  return { sessionId, reconnected: false, cwd: safeCwd };
}

const typed = new TypedWhole();
const typist = new HandOver((id, keys) => sessions.get(id)?.write(keys));
/** All input goes through here: an Enter can change the folder. `byAgent` for a command that an agent runs. */
export function writeToSession(id: string, data: string, byAgent = false) {
  if (!data) return comebacks.seen(id);
  if (!byAgent) {
    if (!typed.mayPass(id, sessions.get(id), data)) return;
    outputs.get(id)?.says.typed(data);
    comebacks.typed(id, data);
  }
  folders.get(id)?.typed(data);
  typist.type(id, data);
}

export function resizeSession(id: string, cols: number, rows: number) {
  outputs.get(id)?.resize(cols, rows);
}

export function closeSession(id: string) {
  const session = sessions.get(id);
  // An SSH session that has ended leaves its picture for the next one in its place.
  closeOutput(id);
  if (session) {
    sessions.delete(id);
    void endShells([session]);
    folders.delete(id);
    comebacks.closed(id);
    tronCommand.ended(id);
    sessionOwners.delete(id);
    sessionPushEvents.delete(id);
    const idx = sessionCreationOrder.indexOf(id);
    if (idx !== -1) sessionCreationOrder.splice(idx, 1);
  }
  histories.remove(id);
}

export async function checkCommand(command: string, sessionId?: string): Promise<boolean | null> {
  if (sessionId && sshSessionIds.has(sessionId)) return sshSessions.get(sessionId)?.checkCommand(command) ?? null;
  return shellWords.exists(command);
}

/** At the other end of an SSH connection. What runs on this computer runs in the open. */
export async function execCommand(sessionId: string, command: string) {
  const session = sshSessions.get(sessionId);
  if (!session) return { stdout: "", stderr: "SSH session not found", exitCode: 1 };
  return session.exec(command).catch((error: Error) => ({ stdout: "", stderr: error.message, exitCode: 1 }));
}

export async function getCwd(sessionId: string): Promise<string | null> {
  // SSH session: get remote CWD
  return folders.get(sessionId)?.get() ?? sshSessions.get(sessionId)?.getCwd() ?? null;
}

export async function getCompletions({ prefix, cwd, sessionId }: { prefix: string; cwd?: string; sessionId?: string }): Promise<string[]> {
  if (sessionId && sshSessionIds.has(sessionId)) return sshSessions.get(sessionId)?.getCompletions(prefix) ?? [];
  return shellWords.complete(prefix, cwd || (sessionId && await folders.get(sessionId)?.get()) || os.homedir());
}

export const getHistory = (sessionId: string) => historyToDraw(outputs.get(sessionId), histories.text(sessionId));

export function getPicture({ sessionId, above }: { sessionId: string; above?: number }) {
  const picture = drawingOf(outputs.get(sessionId), histories, sessionId, above);
  return picture && { ...picture, awaited: comebacks.awaited(sessionId), asks: tronCommand.undecided(sessionId) };
}

export function getMissed({ sessionId, at }: { sessionId: string; at: number | null }) {
  const missed = missedSince(outputs.get(sessionId), histories, sessionId, at);
  return missed && { ...missed, asks: tronCommand.undecided(sessionId) };
}

export function setHistory(sessionId: string, history: string): void {
  if (!sessions.has(sessionId) && !sshSessionIds.has(sessionId)) return;
  outputs.get(sessionId)?.startOver(history, histories.text(sessionId));
  histories.replace(sessionId, history);
}

export async function getSystemInfo(sessionId?: string): Promise<{ platform: string; arch: string; shell: string; release: string; consoleBuild?: number }> {
  // SSH session: get remote system info
  if (sessionId && sshSessionIds.has(sessionId)) {
    const sshSession = sshSessions.get(sessionId);
    if (sshSession) return sshSession.getSystemInfo();
    return { platform: "linux", arch: "unknown", shell: "bash", release: "unknown" };
  }
  const { shell } = shellIntegration.detectShell();
  const shellName = path.basename(shell).replace(/\.exe$/i, "");
  return {
    platform: os.platform(),
    arch: os.arch(),
    shell: shellName,
    release: os.release(),
    consoleBuild,
  };
}

// --- Additional handlers needed for web mode ---

export function readHistory(sessionId: string, lines: number = 100): string {
  return readableHistory(histories.text(sessionId), lines);
}

/** What an agent in a terminal and somebody have said, here or at the other end of an SSH connection. */
const transcripts = new Transcripts((id) => {
  const busyAt = outputs.get(id)?.says.busyAt;
  const far = sshSessions.get(id);
  if (far) return far.reads && { ...far.reads, reports: farAgents.reports(id), busyAt };
  const { pid, ptsName } = (sessions.get(id) ?? {}) as { pid?: number; ptsName?: string };
  return pid ? { pid, ptsName, reports: comebacks.reports(id), asleep: comebacks.asleep(id), busyAt } : null;
}, getCwd);
export const saidIn = (id: string, have?: Have | null, earlier?: boolean) => transcripts.said(id, have, earlier).catch(() => null);
export const lastSaidIn = (id: string, isWhole = false) => transcripts.last(id, isWhole).catch(() => null);
export const saidPicture = (id: string, at: string) => (id === PAST ? past.picture(at) : transcripts.picture(id, at)).catch(() => null);
export const agentWords = (id: string, wanted?: string) => (wanted === undefined ? transcripts.commands(id) : transcripts.files(id, wanted)).catch(() => null);

const openIn = () => transcripts.openIn([...sessions.keys()].filter((id) => outputs.get(id)?.says.agent || comebacks.reports(id).length > 0 || farAgents.reports(id).length > 0));

/** Whether somebody has begun a line there and not sent it. */
export const isBegun = (id: string) => outputs.get(id)?.says.isBegun ?? false;

/** Agents that have reached a limit of their plan and go on when it is over. `onWaiting` hears which ones wait. */
export const limits = {
  onWaiting: (() => {}) as (now: Waiting) => void,
  agents: new GoesOn(() => path.join(os.homedir(), ".tron", "goes-on.json"), {
    said: saidIn,
    openIn,
    wroteAt: (id) => outputs.get(id)?.says.wroteAt ?? 0,
    shows: (id) => outputs.get(id)?.picture.shows(14),
    type: (id, data) => writeToSession(id, data, true),
    tell: (now) => limits.onWaiting(now),
  }),
};

const past = new PastConversations();
export const findProjects = () => past.projects();
/** What somebody has talked about with agents in terminals of this computer. */
export const findConversations = async ({ words, have }: Wanted = {}, who: string) => {
  const open = await openIn();
  return have === undefined ? past.find(words, open) : past.findSaid(words, have, open, who);
};
export { PAST };
export const pastSaid = (about: PartOf) => past.read(about).catch(() => null);

export function clearHistory(sessionId: string): void {
  outputs.get(sessionId)?.picture.clear();
  histories.replace(sessionId, "");
}

const commands = new VisibleCommands(sessionOf);

export function execInTerminal(sessionId: string, command: string, _pushEvent: EventPusher) {
  return commands.run(sessionId, command);
}

/** `isOwn` says which sessions the client may count or clear. */
export function getPersistedHistoryStats(isOwn?: (sessionId: string) => boolean) {
  return histories.stats(isOwn);
}

export function clearAllPersistedHistory(isOwn?: (sessionId: string) => boolean) {
  return histories.clearFiles(isOwn);
}

export function saveSessionLog(data: {
  sessionId: string;
  session: Record<string, unknown>;
  interactions: { role: string; content: string; timestamp: number }[];
  agentThread: { step: string; output: string; payload?: any }[];
  contextSummary?: string;
}): { success: boolean; logId?: string; filePath?: string; error?: string } {
  try {
    const transientSteps = new Set(["streaming", "thinking", "executing"]);
    const cleanedThread = data.agentThread.filter(s => !transientSteps.has(s.step));
    const structuredThread = cleanedThread.map(s => {
      if (s.step === "separator") return { step: s.step, prompt: s.output, payload: s.payload };
      if ((s.step === "executed" || s.step === "failed") && s.output.includes("\n---\n")) {
        const idx = s.output.indexOf("\n---\n");
        let terminalOutput = s.output.slice(idx + 5);
        // eslint-disable-next-line no-control-regex
        terminalOutput = stripOscSequences(terminalOutput).replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
        terminalOutput = stripSentinels(terminalOutput);
        // eslint-disable-next-line no-control-regex
        terminalOutput = terminalOutput.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
        return { step: s.step, command: s.output.slice(0, idx), terminalOutput, payload: s.payload };
      }
      return { step: s.step, content: s.output, payload: s.payload };
    });

    const logId = randomUUID().slice(0, 10);
    const logsDir = path.join(os.homedir(), ".tron", "logs");
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    const filePath = path.join(logsDir, `${logId}.json`);
    const logData = {
      logId, version: 2, generatedAt: new Date().toISOString(),
      session: data.session, interactions: data.interactions,
      agentThread: structuredThread, contextSummary: data.contextSummary,
    };
    fs.writeFileSync(filePath, JSON.stringify(logData, null, 2), "utf-8");
    return { success: true, logId, filePath };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
