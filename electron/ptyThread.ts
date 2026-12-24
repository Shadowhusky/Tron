// This computer's shells, on a thread of their own in the shells' process (see `ptyHost.ts`). Node reads a terminal
// there without passing every kilobyte through Chromium's event loop, as the process's main thread has to.
import * as pty from "node-pty";
import { parentPort } from "worker_threads";
import { readableHistory } from "../shared/execOutput.cjs";
import { HistoryStore } from "../shared/sessionHistory.cjs";
import { isPowerShell } from "../shared/shellIntegration.cjs";
import { lastWords } from "../shared/sessionOutput.cjs";
import { lookUpFolder, programIn, ShellFolder } from "../shared/shellFolder.cjs";
import { atPrompt } from "../shared/shellStart.cjs";
import { consoleBuild, startShell } from "../shared/startShell.cjs";
import { VisibleCommands } from "../shared/visibleCommands.cjs";
import { Outputs } from "./ipc/outputs";
import { Sizes } from "./ipc/sizes";
import type { Order, ShellSpec } from "./ipc/shells";

let folder = "";
const histories = new HistoryStore(() => folder);
const sessions = new Map<string, pty.IPty>();
const folders = new Map<string, ShellFolder>();
const outputs = new Outputs(histories, (id, text) => folders.get(id)?.printed(text), (id, command) => post({ type: "commandEnded", id, command }));
const sizes = new Sizes((id, cols, rows) => outputs.resize(id, cols, rows));
const commands = new VisibleCommands((id) => {
  const shell = sessions.get(id);
  return shell && { shell, type: (data: string) => typeInto(id, data), output: outputs.get(id), prompt: folders.get(id) };
});

/** All input goes through here: an Enter can change the folder, and the size follows the screen that types. One that is only looked at sends nothing to type. */
function typeInto(id: string, data: string, screen?: string) {
  if (screen) sizes.used(id, screen);
  if (!data) return;
  if (screen) outputs.get(id)?.says.typed();
  folders.get(id)?.typed(data);
  sessions.get(id)?.write(data);
}

/** To the shells' process, which passes output and ends to every page, answers to the page that asked, the rest to the main process. */
function post(message: unknown) {
  parentPort!.postMessage(message);
}

function create({ sessionId, shell, args, cols, rows, cwd, env, tells }: ShellSpec) {
  if (sessions.has(sessionId)) return { sessionId, reconnected: true };
  const ptyProcess = startShell(pty, shell, args, { cols, rows, cwd, env });
  histories.open(sessionId);
  folders.set(sessionId, new ShellFolder(ptyProcess.pid, () => lookUpFolder(ptyProcess.pid, () => histories.text(sessionId)), { tells, startedIn: cwd, powershell: isPowerShell(shell) }));
  const output = outputs.open(sessionId, ptyProcess, (data, at) => post({ type: "data", id: sessionId, data, at }), consoleBuild);
  const startedAt = Date.now();
  ptyProcess.onExit(({ exitCode }) => {
    // Ended by Tron, and its place may be taken by a new shell already.
    if (sessions.get(sessionId) !== ptyProcess) return;
    output.push(lastWords({ code: exitCode, startedAt, folder: cwd }));
    output.end();
    post({ type: "exit", id: sessionId, exitCode });
    post({ type: "ended", id: sessionId });
    sessions.delete(sessionId);
    sizes.ended(sessionId);
    folders.delete(sessionId);
    // Its place in the window stays, and so does what it showed. When the computer shuts down, shells end before Tron.
    histories.close(sessionId);
    outputs.close(sessionId);
  });
  sessions.set(sessionId, ptyProcess);
  sizes.started(sessionId, cols, rows);
  return { sessionId, reconnected: false };
}

function close(id: string) {
  const shell = sessions.get(id);
  outputs.close(id);
  shell?.kill();
  sessions.delete(id);
  sizes.ended(id);
  folders.delete(id);
  histories.remove(id);
}

/** What a running session printed. */
const historyOf = (id: string) => (sessions.has(id) ? outputs.history(id) : null);
/** What it shows. */
const pictureOf = (id: string, above?: number) => (sessions.has(id) ? outputs.draw(id, above) : null);

function closeAll() {
  histories.closeAll();
  for (const [id, shell] of sessions) {
    outputs.close(id);
    shell.kill();
  }
  sessions.clear();
  folders.clear();
}

const calls = {
  create,
  foreground: (id: string) => programIn(sessions.get(id)),
  atPrompt: (id: string) => atPrompt(outputs.get(id), folders.get(id)),
  cwd: (id: string) => folders.get(id)?.get() ?? null,
  history: historyOf,
  picture: pictureOf,
  missed: (id: string, at: number | null) => outputs.missed(id, at),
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
