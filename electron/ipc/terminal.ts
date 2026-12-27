import { ipcMain, BrowserWindow, app, powerMonitor } from "electron";
import type { IPty } from "node-pty";
import os from "os";
import fs from "fs";
import path from "path";
import { randomUUID, randomBytes } from "crypto";
import { addForward, sshSessionIds, sshSessions } from "./ssh";
import * as fileTools from "../../shared/fileTools.cjs";
import shellIntegration from "../../shared/shellIntegration.cjs";
import { readableHistory, stripOscSequences, stripSentinels } from "../../shared/execOutput.cjs";
import { FarAgents } from "../../shared/farAgents.cjs";
import { awayFrom } from "../../shared/folderAway.cjs";
import type { Pausable } from "../../shared/outputBrake.cjs";
import type { Resizable } from "../../shared/sessionOutput.cjs";
import { HistoryStore } from "../../shared/sessionHistory.cjs";
import { renewAgentSkill } from "../../shared/agentSkill.cjs";
import { withCommand, writeCommand } from "../../shared/commandFile.cjs";
import { ShellFolder } from "../../shared/shellFolder.cjs";
import { atPrompt } from "../../shared/shellStart.cjs";
import type { SSHSession } from "../../shared/sshSession.cjs";
import project from "../../shared/project.cjs";
import * as shellWords from "../../shared/shellWords.cjs";
import { consoleBuild } from "../../shared/startShell.cjs";
import type { CommandAnswer, CommandAsk, CommandGone } from "../../shared/tronCommand.cjs";
import { PAST, PastConversations, type PartOf, type Wanted } from "../../shared/pastConversations.cjs";
import { GoesOn, type Waiting } from "../../shared/goesOn.cjs";
import { Transcripts, type Have } from "../../shared/transcript.cjs";
import { HandOver, TypedWhole } from "../../shared/typedWhole.cjs";
import { VisibleCommands } from "../../shared/visibleCommands.cjs";
import { finishBeforeQuit } from "../quitting";
import { readSettings } from "./config";
import { Outputs } from "./outputs";
import { pageOwner } from "./pageOwner";
import { ShellHost, type Heard, type Order } from "./shells";
import { Sizes } from "./sizes";

/** SSH sessions. This computer's shells run in `host`. */
const sessions = new Map<string, IPty>();
const historyFolder = () => path.join(app.getPath("userData"), "terminal-history");
const histories = new HistoryStore(historyFolder);
/** What shells on other computers say of their prompt and their folder. */
const folders = new Map<string, ShellFolder>();
export const farAgents = new FarAgents(() => path.join(app.getPath("userData"), "far-agents.json"));
const outputs = new Outputs(histories, (id, text) => {
  folders.get(id)?.printed(text);
  farAgents.hear(id, text);
}, (id, command) => far.onCommandEnded(id, command));
const commands = new VisibleCommands((id) => {
  const shell = sessions.get(id);
  return shell && { shell, type: (data: string) => typeInto(id, data), output: outputs.get(id), prompt: folders.get(id) };
});
let getWindow: () => BrowserWindow | null = () => null;
/** The sizes that screens want for them. */
const sizes = new Sizes((id, cols, rows) => outputs.resize(id, cols, rows));

/** At the other end of an SSH connection. What runs on this computer runs in the open. */
async function execThere(sessionId: string, command: string) {
  const session = sshSessions.get(sessionId);
  if (!session) return { stdout: "", stderr: "SSH session not found", exitCode: 1 };
  return session.exec(command).catch((error: Error) => ({ stdout: "", stderr: error.message, exitCode: 1 }));
}

/** What `host` does for the shells of this computer, for those on others. They live in this process, beside the page that opened them. */
export const far = {
  has: (id: string) => sshSessionIds.has(id),
  /** Gets what a page gets, for the devices that show one of them. */
  hear: null as ((message: Heard) => void) | null,
  /** One has begun or ended. */
  changed: () => {},
  ended(id: string) {
    sizes.ended(id);
    far.hear?.({ type: "exit", id, exitCode: 0 });
  },
  onCommandEnded: (() => {}) as ShellHost["onCommandEnded"],
  tell(order: Order) {
    if (order.type === "write") typeInto(order.id, order.data, order.screen);
    else if (order.type === "resize") sizes.sized(order.id, order.screen ?? "app", order.cols, order.rows);
    else if (order.type === "left") {
      outputs.confirm(order.screen, order.id, null);
      sizes.left(order.screen, order.id);
    }
  },
  drawn: (screen: string, id: string, at: number | null) => outputs.confirm(screen, id, at),
  calls: {
    history: (id: string) => outputs.history(id),
    picture: (id: string, above?: number) => outputs.draw(id, above),
    missed: (id: string, at: number | null) => outputs.missed(id, at),
    readHistory: (id: string, lines?: number) => readableHistory(histories.text(id), lines),
    cwd: (id: string) => getCwd(id),
    foreground: () => null,
    atPrompt: (id: string) => atPrompt(outputs.get(id), folders.get(id)),
    clearHistory: (id: string) => outputs.clear(id),
    run: (id: string, command: string) => commands.run(id, command),
  },
  /** Questions about its machine: files, words, rules. */
  ask(id: string, channel: string, data: object): unknown {
    const session = sshSessions.get(id);
    if (!session) throw new Error("That session is closed in the app.");
    const about = { ...data, sessionId: id };
    if (fileTools.CHANNELS.includes(channel)) return fileTools.answer(channel, about, sshSessions);
    const over = (command: string) => session.exec(command, 5000);
    const { prefix = "", command = "" } = data as { prefix?: string; command?: string };
    switch (channel) {
      case "file.saveTempImage": return fileTools.keep(about as fileTools.Pasted, sshSessions);
      case "terminal.getSystemInfo": return session.getSystemInfo();
      case "terminal.getCompletions": return session.getCompletions(prefix);
      case "terminal.checkCommand": return session.checkCommand(command);
      case "terminal.exec": return execThere(id, command);
      case "project.files": return project.listFilesOver(over);
      case "rules.read": return project.readRulesOver(over);
      case "ssh.forward.add": return addForward(about);
      default: throw new Error(`Only the app can do that: ${channel}`);
    }
  },
};

export const host = new ShellHost(historyFolder, (ended) => {
  const page = getWindow()?.webContents;
  for (const id of ended) {
    if (!page || page.isDestroyed()) continue;
    page.send("terminal.incomingData", { id, data: "\r\n\x1b[31m[Process exited]\x1b[0m\r\n" });
    page.send("terminal.exit", { id, exitCode: 0 });
  }
});

/** What an agent in a terminal and somebody have said, here or at the other end of an SSH connection. */
const transcripts = new Transcripts((id) => {
  if (host.sessions.has(id)) return host.call("shellOf", id);
  const there = sshSessions.get(id)?.reads;
  return there && { ...there, reports: farAgents.reports(id), busyAt: outputs.get(id)?.says.busyAt };
}, (id) => getCwd(id));
export const saidIn = (id: string, have?: Have | null, earlier?: boolean) => transcripts.said(id, have, earlier).catch(() => null);
export const lastSaidIn = (id: string, isWhole = false) => transcripts.last(id, isWhole).catch(() => null);
export const saidPicture = (id: string, at: string) => (id === PAST ? past.picture(at) : transcripts.picture(id, at)).catch(() => null);
/** What somebody can write to that agent: its commands, or the files where it works that are called like `wanted`. */
export const agentWords = (id: string, wanted?: string) => (wanted === undefined ? transcripts.commands(id) : transcripts.files(id, wanted)).catch(() => null);

/** Whether somebody has begun a line there and not sent it. */
export const isBegun = (id: string) => (host.sessions.has(id) ? host.call("isBegun", id) : (outputs.get(id)?.says.isBegun ?? false));

/** Agents that have reached a limit of their plan and go on when it is over. `onWaiting` hears which ones wait. */
export const limits = {
  onWaiting: (() => {}) as (now: Waiting) => void,
  agents: new GoesOn(() => path.join(app.getPath("userData"), "goes-on.json"), {
    said: saidIn,
    openIn: async () => transcripts.openIn([...(host.running ? await host.call("agents") : []), ...[...sshSessionIds].filter((id) => outputs.get(id)?.says.agent || farAgents.reports(id).length > 0)]),
    wroteAt: (id) => (host.sessions.has(id) ? host.call("wroteAt", id) : (outputs.get(id)?.says.wroteAt ?? 0)),
    shows: (id) => (host.sessions.has(id) ? host.call("shows", id, 14) : (outputs.get(id)?.picture.shows(14) ?? "")),
    type: (id, data) => typeInto(id, data),
    tell: (now) => limits.onWaiting(now),
  }),
};

const past = new PastConversations();
export const findProjects = () => past.projects();

const running = <T,>(id: string, ask: () => Promise<T>) => (host.sessions.has(id) ? ask().catch(() => null) : null);
/** What a terminal has printed, and what it shows. A session without a shell, or on a machine that is away, has left it on the disk. */
export const historyOf = async (id: string) => (await running(id, () => host.call("history", id))) ?? outputs.history(id);
export const pictureOf = async (id: string, above?: number) => (await running(id, () => host.call("picture", id, above))) ?? outputs.draw(id, above);
/** What somebody has talked about with agents in terminals of this computer. */
export const findConversations = async ({ words, have }: Wanted = {}, who = "app") => {
  const openIn = await transcripts.openIn(host.running ? await host.call("agents") : []);
  return have === undefined ? past.find(words, openIn) : past.findSaid(words, have, openIn, who);
};

/** Called when closing may be cut short. */
export function persistAllHistory() {
  histories.saveAll();
  if (host.running) void host.call("save").catch(() => {});
}

/** Everything a shell prints over SSH is kept for later and sent to the page. */
export function openOutput(
  sessionId: string,
  shell: Pausable & Resizable & { onData(listener: (data: string) => void): unknown },
  send: (data: string, at: number) => void,
) {
  return outputs.open(sessionId, shell, (data, at, size) => {
    send(data, at);
    far.hear?.({ type: "data", id: sessionId, data, at, ...size });
  });
}

/** Listens to what a shell on another computer says of itself, when it is one that Tron has started there. Null when it has ended. */
export function follow(sessionId: string, session: SSHSession | null) {
  const shell = session?.shellThere;
  if (shell) folders.set(sessionId, new ShellFolder(shell.pid, () => session!.getCwd(), { tells: shell.tells }));
  else folders.delete(sessionId);
  if (!session) {
    far.ended(sessionId);
    farAgents.ended(sessionId);
  }
  far.changed();
}

/** Nothing that a session has shown counts any more. */
export function forgetOutput(sessionId: string) {
  outputs.close(sessionId);
  histories.remove(sessionId);
}

const forgetScreen = (screen: string) => outputs.forget(screen);
/** Whether a device shows a session, and so can answer the questions about it. See elsewhere.ts. */
export const onDevices: { tell: (step: "asks" | "gone", ask: CommandAsk | CommandGone) => boolean } = { tell: () => false };
/** The `tron` command for the shells. */
const commandFolder = () => path.join(app.getPath("userData"), "bin");

/** Whether agents go on with their conversation after a restart. */
async function comesBack() {
  const settings = await Promise.resolve(readSettings()).catch(() => undefined);
  return (settings?.aiBehavior as { agentsComeBack?: boolean } | undefined)?.agentsComeBack !== false;
}

const typed = new TypedWhole();
const typist = new HandOver((id, keys) => sessions.get(id)?.write(keys));
/** `screen` is who typed, when it was a person: the size follows the screen where somebody is. */
function typeInto(sessionId: string, data: string, screen?: string) {
  if (host.sessions.has(sessionId)) return host.tell({ type: "write", id: sessionId, data, screen });
  if (screen) sizes.used(sessionId, screen);
  if (!data || (screen && !typed.mayPass(sessionId, sessions.get(sessionId), data))) return;
  if (screen) outputs.get(sessionId)?.says.typed(data);
  folders.get(sessionId)?.typed(data);
  typist.type(sessionId, data);
}

export async function getCwd(sessionId: string): Promise<string | null> {
  // SSH session: get remote CWD
  if (sshSessionIds.has(sessionId)) return folders.get(sessionId)?.get() ?? sshSessions.get(sessionId)?.getCwd() ?? null;
  return host.sessions.has(sessionId) ? host.call("cwd", sessionId).catch(() => null) : null;
}

export function getSessions() {
  return sessions;
}

/** Kill all tracked child processes and PTY sessions. Persists history to disk first. */
export function cleanupAllSessions() {
  histories.closeAll();

  shellWords.stopHidden();

  for (const [id, session] of sessions) {
    outputs.close(id);
    try {
      session.kill();
    } catch { }
  }
  sessions.clear();
  void host.closeAll().catch(() => {});
}

export function registerTerminalHandlers(
  getMainWindow: () => BrowserWindow | null,
) {
  getWindow = getMainWindow;
  histories.tidy();
  app.on("render-process-gone", persistAllHistory);
  process.on("exit", persistAllHistory);
  void app.whenReady().then(() => powerMonitor.on("suspend", persistAllHistory));
  ipcMain.on("terminal.connect", (event) => host.connect(event.sender));
  try {
    writeCommand(commandFolder());
  } catch (error) {
    console.error("[Tron] The tron command could not be written:", error);
  }
  void renewAgentSkill().catch((error) => console.error("[Tron] The skill for agents could not be renewed:", error));
  ipcMain.on("command.answer", (_event, answer: CommandAnswer) => host.tell({ ...answer, type: "command", step: "asks" }));
  ipcMain.on("command.done", (_event, answer: CommandAnswer) => host.tell({ ...answer, type: "command", step: "acts" }));
  host.onCommand = (step, ask) => {
    const page = getWindow()?.webContents;
    const isShown = !!page && !page.isDestroyed();
    if (isShown) page.send(`command.${step}`, ask);
    const isOnDevice = step !== "acts" && onDevices.tell(step, ask);
    if (step !== "gone" && !isShown && !isOnDevice) host.tell({ type: "command", step, id: ask.id, n: ask.n, answer: null });
  };
  finishBeforeQuit(() => host.running, () => host.quit());

  ipcMain.handle("terminal.history.getStats", () => histories.stats());
  ipcMain.handle("terminal.history.clearAll", () => histories.clearFiles());

  ipcMain.handle("terminal.getShellHistory", () => shellWords.typedBefore());

  // Check if a PTY session is still alive (for reconnection after renderer refresh)
  ipcMain.handle("terminal.sessionExists", (_event, sessionId: string) => {
    if (sshSessionIds.has(sessionId)) {
      return sshSessions.get(sessionId)?.connected === true;
    }
    return host.sessions.has(sessionId);
  });

  // The program that has the terminal, or null when nobody can tell
  ipcMain.handle("terminal.foreground", (_event, sessionId: string) =>
    host.sessions.has(sessionId) ? host.call("foreground", sessionId).catch(() => null) : null);

  ipcMain.handle("terminal.atPrompt", (_event, sessionId: string) =>
    host.sessions.has(sessionId) ? host.call("atPrompt", sessionId).catch(() => null) : atPrompt(outputs.get(sessionId), folders.get(sessionId)));

  // Create Session (or reconnect to existing one)
  ipcMain.handle(
    "terminal.create",
    async (_event, { cols, rows, cwd, newId, reconnectId = newId, of, atHome }) => {
      // If reconnectId is provided and a PTY with that ID exists, reuse it.
      // Do NOT resize here — the renderer's Terminal component will send the
      // correct dimensions after mounting and registering its data listener.
      // Resizing now would trigger SIGWINCH → TUI redraw before the renderer
      // can capture the output, causing stale data in the history buffer.
      const isThere = () => !!reconnectId && host.sessions.has(reconnectId);
      if (isThere()) return { sessionId: reconnectId, reconnected: true };

      const wanted = cwd || os.homedir();
      const away = await awayFrom(wanted);
      if (isThere()) return { sessionId: reconnectId, reconnected: true };
      // One that comes back waits for its folder. Started somewhere else it would forget where it belongs, and its agent.
      if (away && (of || reconnectId !== newId) && !atHome) return { sessionId: reconnectId, away };

      const { shell, args: shellArgs } = shellIntegration.detectShell();
      // Reuse old session ID when reconnecting after app restart
      const sessionId = reconnectId || randomUUID();

      try {
        // Clean environment: strip Electron/Node npm vars that conflict
        // with user tools like nvm (which rejects npm_config_prefix).
        const cleanEnv: Record<string, string> = { ...process.env as Record<string, string> };
        // Suppress zsh end-of-line mark (Unix only; harmless but unnecessary on Windows)
        if (os.platform() !== "win32") cleanEnv.PROMPT_EOL_MARK = "";
        delete cleanEnv.npm_config_prefix;
        delete cleanEnv.npm_config_loglevel;
        delete cleanEnv.npm_config_production;
        delete cleanEnv.NODE_ENV;

        const safeCwd = away ? os.homedir() : wanted;

        // Markers around every command (zsh, bash, fish, PowerShell).
        const started = shellIntegration.integrate(shell, shellArgs, withCommand(cleanEnv, commandFolder()), path.join(app.getPath("userData"), "shell-init"));
        const created = await host.call("create", {
          sessionId,
          shell,
          args: started.args,
          cols: cols || 80,
          rows: rows || 30,
          cwd: safeCwd,
          env: started.env,
          tells: started.tells,
          of,
          comesBack: await comesBack(),
        });
        host.sessions.add(sessionId);
        return { cwd: safeCwd, ...created };
      } catch (e) {
        console.error("Failed to create PTY session:", e);
        throw e;
      }
    },
  );

  // Terminal Input/Output/Resize
  ipcMain.on("terminal.write", (_event, { id, data }) => {
    typeInto(id, data, "app");
  });

  ipcMain.on("terminal.resize", (_event, { id, cols, rows }) => {
    if (host.sessions.has(id)) host.tell({ type: "resize", id, cols, rows });
    else sizes.sized(id, "app", cols, rows);
  });

  // For SSH sessions. Pages tell this computer's shells through their port.
  ipcMain.on("terminal.drawn", (event, { id, at }: { id: string; at: number | null }) => {
    outputs.confirm(pageOwner(event.sender, forgetScreen), id, at);
  });

  ipcMain.on("terminal.close", (_event, id) => {
    if (host.sessions.delete(id)) {
      host.tell({ type: "close", id });
      return;
    }
    const session = sessions.get(id);
    outputs.close(id);
    folders.delete(id);
    far.ended(id);
    if (session) {
      session.kill();
      sessions.delete(id);
    }
    // Also for panes with no live session (dropped / never-reconnected SSH)
    histories.remove(id);
  });

  ipcMain.handle("terminal.checkCommand", async (_event, data) => {
    // Support both old (string) and new (object with sessionId) formats
    const command = typeof data === "string" ? data : data.command;
    const sessionId = typeof data === "object" ? data.sessionId : undefined;

    if (sessionId && sshSessionIds.has(sessionId)) return sshSessions.get(sessionId)?.checkCommand(command) ?? null;
    return shellWords.exists(command);
  });

  ipcMain.handle("terminal.exec", (_event, { sessionId, command }: { sessionId: string; command: string }) => execThere(sessionId, command));

  ipcMain.handle("terminal.getCwd", (_event, sessionId: string) => getCwd(sessionId));

  // Get system info (OS, shell, arch) for agent environment context
  ipcMain.handle("terminal.getSystemInfo", async (_event, sessionId?: string) => {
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
  });

  ipcMain.handle(
    "terminal.getCompletions",
    async (
      _event,
      {
        prefix,
        cwd,
        sessionId,
      }: { prefix: string; cwd?: string; sessionId?: string },
    ) => {
      if (sessionId && sshSessionIds.has(sessionId)) return sshSessions.get(sessionId)?.getCompletions(prefix) ?? [];
      return shellWords.complete(prefix, cwd || (sessionId && await getCwd(sessionId)) || os.homedir());
    },
  );

  // Pages ask the shells' process through their port, where the answer cannot overtake the output.
  ipcMain.handle("terminal.getHistory", (_event, sessionId: string) => historyOf(sessionId));
  ipcMain.handle("terminal.getPicture", (_event, { sessionId, above }: { sessionId: string; above?: number }) => pictureOf(sessionId, above));

  // Inject saved terminal history into a session (used when loading sync tabs)
  ipcMain.handle("terminal.setHistory", (_event, { sessionId, history }: { sessionId: string; history: string }) => {
    if (host.sessions.has(sessionId)) return host.call("setHistory", sessionId, history);
    if (sessions.has(sessionId)) outputs.startOver(sessionId, history);
  });

  ipcMain.handle("terminal.scanCommands", () => shellWords.commands());

  // Read session history (for agent "read_terminal" tool)
  ipcMain.handle("terminal.readHistory", async (_event, { sessionId, lines = 100 }) => {
    try {
      if (host.sessions.has(sessionId)) return await host.call("readHistory", sessionId, lines);
      return readableHistory(histories.text(sessionId), lines);
    } catch (err: any) {
      return `(Error reading terminal: ${err.message})`;
    }
  });

  ipcMain.handle("terminal.said", (_event, { sessionId, have, earlier }: { sessionId: string; have?: Have; earlier?: boolean }) => saidIn(sessionId, have, earlier));
  ipcMain.handle("terminal.lastSaid", (_event, { sessionId, isWhole }: { sessionId: string; isWhole?: boolean }) => lastSaidIn(sessionId, isWhole));
  ipcMain.handle("terminal.limit", (_event, { sessionId }: { sessionId: string }) => limits.agents.limit(sessionId));
  ipcMain.handle("terminal.goOn", (_event, { sessionId, on }: { sessionId: string; on: boolean }) => limits.agents.want(sessionId, on));
  ipcMain.handle("terminal.waiting", () => limits.agents.waiting());
  limits.agents.start();
  finishBeforeQuit(() => limits.agents.isUnsaved, () => limits.agents.stop());
  ipcMain.handle("terminal.agentWords", (_event, { sessionId, wanted }: { sessionId: string; wanted?: string }) => agentWords(sessionId, wanted));
  ipcMain.handle("terminal.saidPicture", (_event, { sessionId, at }: { sessionId: string; at: string }) => saidPicture(sessionId, at));

  ipcMain.handle("terminal.projects", findProjects);
  ipcMain.handle("terminal.conversations", (_event, about?: Wanted) => findConversations(about));
  ipcMain.handle("terminal.pastSaid", (_event, about: PartOf) => past.read(about).catch(() => null));

  ipcMain.handle("terminal.clearHistory", (_event, sessionId: string) => {
    if (host.sessions.has(sessionId)) return host.call("clearHistory", sessionId);
    outputs.clear(sessionId);
  });

  // Execute a command visibly in the PTY and capture output via sentinel marker.
  // The command runs in the user's terminal so they see it, but we also capture
  // the output to feed back to the agent.
  ipcMain.handle(
    "terminal.execInTerminal",
    (_event, { sessionId, command }: { sessionId: string; command: string }) =>
      host.sessions.has(sessionId) ? host.call("run", sessionId, command) : commands.run(sessionId, command),
  );

  ipcMain.handle("file.saveTempImage", (_event, data: fileTools.Pasted) => fileTools.keep(data, sshSessions));

  for (const channel of fileTools.CHANNELS) {
    ipcMain.handle(channel, (_event, data) => fileTools.answer(channel, data, sshSessions));
  }

  // Save a session log to disk for debugging / sharing
  ipcMain.handle(
    "log.saveSessionLog",
    async (
      _event,
      {
        sessionId,
        session: sessionMeta,
        interactions,
        agentThread,
        contextSummary,
      }: {
        sessionId: string;
        session: Record<string, unknown>;
        interactions: { role: string; content: string; timestamp: number }[];
        agentThread: { step: string; output: string; payload?: any }[];
        contextSummary?: string;
      },
    ) => {
      try {
        // Filter transient steps from agentThread
        const transientSteps = new Set(["streaming", "thinking", "executing"]);
        const cleanedThread = agentThread.filter((s) => !transientSteps.has(s.step));

        // Restructure each step into a structured log entry
        const structuredThread = cleanedThread.map((s) => {
          // Strip base64 image data from separator outputs
          if (s.step === "separator" && s.output.includes("\n---images---\n")) {
            return { step: s.step, prompt: s.output.slice(0, s.output.indexOf("\n---images---\n")), note: "(images attached)", payload: s.payload };
          }
          if (s.step === "separator") {
            return { step: s.step, prompt: s.output, payload: s.payload };
          }

          // Split executed/failed steps on "\n---\n" into command + terminal output
          if ((s.step === "executed" || s.step === "failed") && s.output.includes("\n---\n")) {
            const idx = s.output.indexOf("\n---\n");
            const command = s.output.slice(0, idx);
            let terminalOutput = s.output.slice(idx + 5);
            // Clean ANSI codes and sentinels from terminal output
            // eslint-disable-next-line no-control-regex
            terminalOutput = stripOscSequences(terminalOutput).replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
            // Use robust sentinels stripped
            terminalOutput = stripSentinels(terminalOutput);
            // eslint-disable-next-line no-control-regex
            terminalOutput = terminalOutput.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
            return { step: s.step, command, terminalOutput, payload: s.payload };
          }

          // For done/question/thought/system/error/warning — keep as-is with a content field
          return { step: s.step, content: s.output, payload: s.payload };
        });

        // Generate log ID and paths
        const logId = randomBytes(5).toString("hex");
        const logsDir = path.join(app.getPath("userData"), "logs");
        if (!fs.existsSync(logsDir)) {
          fs.mkdirSync(logsDir, { recursive: true });
        }
        const filePath = path.join(logsDir, `${logId}.json`);

        const logData = {
          logId,
          version: 2,
          generatedAt: new Date().toISOString(),
          session: sessionMeta,
          interactions,
          agentThread: structuredThread,
          contextSummary: contextSummary || undefined,
        };

        fs.writeFileSync(filePath, JSON.stringify(logData, null, 2), "utf-8");
        return { success: true, logId, filePath };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    },
  );
}
