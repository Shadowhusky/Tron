// This computer's shells, on a thread of their own in the shells' process (see `ptyHost.ts`). Node reads a terminal
// there without passing every kilobyte through Chromium's event loop, as the process's main thread has to.
import * as pty from "node-pty";
import path from "path";
import { parentPort } from "worker_threads";
import { Comebacks } from "../shared/comebacks.cjs";
import { readableHistory } from "../shared/execOutput.cjs";
import { HistoryStore } from "../shared/sessionHistory.cjs";
import { isPowerShell, shellKind } from "../shared/shellIntegration.cjs";
import { lastWords } from "../shared/sessionOutput.cjs";
import { lookUpFolder, programIn, ShellFolder } from "../shared/shellFolder.cjs";
import { atPrompt } from "../shared/shellStart.cjs";
import { consoleBuild, endShells, startShell } from "../shared/startShell.cjs";
import { TronCommand } from "../shared/tronCommand.cjs";
import { HandOver } from "../shared/typedWhole.cjs";
import { VisibleCommands } from "../shared/visibleCommands.cjs";
import { Outputs } from "./ipc/outputs";
import { Sizes } from "./ipc/sizes";
import type { Order, ShellSpec } from "./ipc/shells";

let folder = "";
const histories = new HistoryStore(() => folder);
const sessions = new Map<string, pty.IPty>();
const folders = new Map<string, ShellFolder>();
const outputs = new Outputs(
  histories,
  (id, text, isNews) => {
    folders.get(id)?.printed(text);
    comebacks.hear(id, text, isNews);
  },
  (id, command) => post({ type: "commandEnded", id, command }),
);
const typist = new HandOver((id, keys) => sessions.get(id)?.write(keys));
const sizes = new Sizes((id, cols, rows) => outputs.resize(id, cols, rows));
const sessionOf = (id: string) => {
  const shell = sessions.get(id);
  return shell && { shell, type: (data: string) => typeInto(id, data), output: outputs.get(id), prompt: folders.get(id) };
};
const commands = new VisibleCommands(sessionOf);
const comebacks = new Comebacks(() => path.join(path.dirname(folder), "comebacks.json"), sessionOf);
const tronCommand = new TronCommand(sessionOf, (step, ask) => post({ type: "command", step, ask }));

/** All input goes through here: an Enter can change the folder, and the size follows the screen that types. One that is only looked at sends nothing to type. */
function typeInto(id: string, data: string, screen?: string) {
  if (screen) sizes.used(id, screen);
  if (!data) return comebacks.seen(id);
  if (screen) {
    outputs.get(id)?.says.typed(data);
    comebacks.typed(id, data);
  }
  folders.get(id)?.typed(data);
  typist.type(id, data);
}

/** To the shells' process, which passes output and ends to every page, answers to the page that asked, the rest to the main process. */
function post(message: unknown) {
  parentPort!.postMessage(message);
}

function create({ sessionId, shell, args, cols, rows, cwd: usual, env, tells, of, comesBack }: ShellSpec) {
  if (sessions.has(sessionId)) return { sessionId, reconnected: true };
  const { token, folder: left } = comebacks.begin(sessionId, { kind: shellKind(shell), of, cwd: usual, isWanted: comesBack });
  const cwd = left ?? usual;
  const ptyProcess = startShell(pty, shell, args, { cols, rows, cwd, env: { ...env, ...tronCommand.environment(sessionId) }, token });
  histories.open(sessionId);
  folders.set(sessionId, new ShellFolder(ptyProcess.pid, () => lookUpFolder(ptyProcess.pid, () => histories.text(sessionId)), { tells, startedIn: cwd, powershell: isPowerShell(shell) }));
  const output = outputs.open(sessionId, ptyProcess, (data, at, size) => post({ type: "data", id: sessionId, data, at, ...size }), consoleBuild);
  const startedAt = Date.now();
  ptyProcess.onExit(({ exitCode, signal }) => {
    // Ended by Tron, and its place may be taken by a new shell already.
    if (sessions.get(sessionId) !== ptyProcess) return;
    output.push(lastWords({ code: exitCode, startedAt, folder: cwd }));
    output.end();
    post({ type: "exit", id: sessionId, exitCode });
    post({ type: "ended", id: sessionId });
    sessions.delete(sessionId);
    sizes.ended(sessionId);
    folders.delete(sessionId);
    comebacks.ended(sessionId, !exitCode && !signal);
    tronCommand.ended(sessionId);
    // Its place in the window stays, and so does what it showed. When the computer shuts down, shells end before Tron.
    histories.close(sessionId);
    outputs.close(sessionId);
  });
  sessions.set(sessionId, ptyProcess);
  sizes.started(sessionId, cols, rows);
  return { sessionId, reconnected: false, cwd };
}

function close(id: string) {
  const shell = sessions.get(id);
  outputs.close(id);
  sessions.delete(id);
  if (shell) void endShells([shell]);
  sizes.ended(id);
  folders.delete(id);
  comebacks.closed(id);
  tronCommand.ended(id);
  histories.remove(id);
}

/** What a running session printed. */
const historyOf = (id: string) => (sessions.has(id) ? outputs.history(id) : null);
/** What it shows. */
function pictureOf(id: string, above?: number) {
  const picture = sessions.has(id) ? outputs.draw(id, above) : null;
  return picture && { ...picture, awaited: comebacks.awaited(id), asks: tronCommand.undecided(id) };
}

async function endAll() {
  await comebacks.finish();
  histories.closeAll();
  const shells = [...sessions.values()];
  for (const id of sessions.keys()) {
    comebacks.stopped(id);
    outputs.close(id);
  }
  sessions.clear();
  folders.clear();
  tronCommand.close();
  await endShells(shells);
}
let ending: Promise<void> | null = null;
/** Asked twice when Tron quits. */
const closeAll = () => (ending ??= endAll().finally(() => (ending = null)));

const calls = {
  create,
  foreground: (id: string) => programIn(sessions.get(id)),
  atPrompt: (id: string) => atPrompt(outputs.get(id), folders.get(id)),
  /** The sessions where an agent has said something. */
  agents: () => [...sessions.keys()].filter((id) => outputs.get(id)?.says.agent || comebacks.reports(id).length > 0),
  /** To look for its programs. */
  shellOf: (id: string) => {
    const { pid, ptsName } = (sessions.get(id) ?? {}) as { pid?: number; ptsName?: string };
    return pid === undefined ? null : { pid, ptsName, reports: comebacks.reports(id), asleep: comebacks.asleep(id), busyAt: outputs.get(id)?.says.busyAt };
  },
  /** When somebody has typed a text there last. */
  wroteAt: (id: string) => outputs.get(id)?.says.wroteAt ?? 0,
  /** Whether somebody has begun a line there and not sent it. */
  isBegun: (id: string) => outputs.get(id)?.says.isBegun ?? false,
  /** What stands at the bottom of its screen. */
  shows: (id: string, lines: number) => outputs.get(id)?.picture.shows(lines) ?? "",
  cwd: (id: string) => folders.get(id)?.get() ?? null,
  history: historyOf,
  picture: pictureOf,
  missed: (id: string, at: number | null) => {
    const missed = outputs.missed(id, at);
    return missed && { ...missed, asks: tronCommand.undecided(id) };
  },
  setHistory: (id: string, text: string) => {
    if (sessions.has(id)) outputs.startOver(id, text);
  },
  clearHistory: (id: string) => outputs.clear(id),
  readHistory: (id: string, lines?: number) => readableHistory(histories.text(id), lines),
  run: (id: string, command: string) => commands.run(id, command),
  save: () => histories.saveAll(),
  closeAll,
};

export type Calls = typeof calls;

async function answer(n: number, method: keyof Calls, args: unknown[]) {
  try {
    const value = await (calls[method] as (...args: unknown[]) => unknown)(...args);
    post({ type: "answer", n, value });
  } catch (error) {
    post({ type: "answer", n, error: error instanceof Error ? error.message : String(error) });
  }
}

function obey(order: Order) {
  if (order.type === "write") typeInto(order.id, order.data, order.screen);
  else if (order.type === "resize") sizes.sized(order.id, order.screen ?? "app", order.cols, order.rows);
  else if (order.type === "left") {
    outputs.confirm(order.screen, order.id, null);
    sizes.left(order.screen, order.id);
  } else if (order.type === "close") close(order.id);
  else if (order.type === "command") tronCommand.hear(order.step, order);
}

parentPort!.on("message", (data) => {
  try {
    if (data.type === "start") folder = data.folder;
    else if (data.type === "forget") {
      outputs.forget(data.screen);
      sizes.left(data.screen);
    }
    else if (data.type === "call") void answer(data.n, data.method, data.args);
    else if (data.type === "terminal.write") typeInto(data.id, data.data, data.screen);
    else if (data.type === "terminal.drawn") outputs.confirm(data.screen, data.id, data.at);
    else if (data.type === "terminal.getHistory") post({ type: "asked", screen: data.screen, n: data.n, answer: historyOf(data.id) });
    else if (data.type === "terminal.getPicture") post({ type: "asked", screen: data.screen, n: data.n, answer: pictureOf(data.id, data.above) });
    else obey(data);
  } catch (error) {
    console.error("[Terminal] An order failed:", error);
  }
});

// Every shell would end with this thread.
process.on("uncaughtException", (error) => console.error("[Terminal] Error in the shells' thread:", error));
process.on("unhandledRejection", (error) => console.error("[Terminal] Error in the shells' thread:", error));
