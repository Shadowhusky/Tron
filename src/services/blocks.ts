/**
 * Per-session shell-block store. Each Block represents one command + its
 * captured output, bracketed by OSC 1337 markers emitted by Tron's shell
 * integration for zsh, bash, fish and PowerShell (shared/shellIntegration.cjs).
 *
 * Block data is the structured replacement for our current
 * "regex-strip-ANSI scrollback" approach to feeding the agent context —
 * it gives the LLM clean cmd/exitCode/output triples instead of raw
 * terminal soup.
 *
 * The store is a thin singleton (no React context) so the xterm OSC
 * handler in Terminal.tsx, the agent loop in services/ai/index.ts, and
 * any future sidebar UI can all observe the same data without prop
 * drilling. State is in-memory only; blocks are evicted on PTY close.
 */
import { useSyncExternalStore } from "react";
import { ServedPage } from "../utils/servedPage";

export interface Block {
  /** Stable ID composed of (PTY pid, sequence). Unique within a session. */
  id: string;
  /** The command line as exec'd by the shell. */
  command: string;
  /** Captured stdout/stderr — raw bytes from the PTY between markers. */
  output: string;
  /** Exit code reported by the precmd hook. -1 if the block is still open. */
  exitCode: number;
  /** Working directory at command-end (from PWD in the precmd hook). */
  cwd: string;
  /** ms-precision wall-clock start time (Date.now() when preexec fired). */
  startedAt: number;
  /** ms-precision finish time. 0 if still running. */
  finishedAt: number;
  /** True until the BlockEnd marker arrives. */
  open: boolean;
}

type Listener = (sessionId: string, blocks: Block[]) => void;

const sessionBlocks = new Map<string, Block[]>();
/** The currently-open block per session — output appended here until end. */
const openBlock = new Map<string, Block>();
/** Finds the page that the running command serves, like a dev server does. */
const served = new Map<string, ServedPage>();
const listeners = new Set<Listener>();

/** Cap to keep memory bounded on long-running terminals. ~500 commands is
 *  enough scrollback for context; older blocks fall off the front. */
const MAX_BLOCKS_PER_SESSION = 500;
/** Per-block output cap. The agent rarely needs more than this; long
 *  outputs get a `[truncated]` suffix. Matches the strip-ANSI cleanup
 *  budget we already use for scrollback. */
const MAX_OUTPUT_BYTES = 64 * 1024;

function notify(sessionId: string) {
  const blocks = sessionBlocks.get(sessionId) || [];
  for (const l of listeners) l(sessionId, blocks);
}

export function startBlock(
  sessionId: string,
  blockId: string,
  command: string,
): Block {
  // Close any block that was orphaned (e.g. shell exec'd without a precmd
  // running, or a previous BlockStart had no matching End).
  const prev = openBlock.get(sessionId);
  if (prev && prev.open) {
    prev.open = false;
    prev.finishedAt = Date.now();
  }
  const block: Block = {
    id: blockId,
    command,
    output: "",
    exitCode: -1,
    cwd: "",
    startedAt: Date.now(),
    finishedAt: 0,
    open: true,
  };
  const list = sessionBlocks.get(sessionId) || [];
  list.push(block);
  while (list.length > MAX_BLOCKS_PER_SESSION) list.shift();
  sessionBlocks.set(sessionId, list);
  openBlock.set(sessionId, block);
  served.set(sessionId, new ServedPage());
  notify(sessionId);
  return block;
}

export function appendBlockOutput(sessionId: string, chunk: string): void {
  const block = openBlock.get(sessionId);
  if (!block || !block.open) return;
  if (served.get(sessionId)?.hear(chunk)) notify(sessionId);
  if (block.output.length >= MAX_OUTPUT_BYTES) return;
  const remaining = MAX_OUTPUT_BYTES - block.output.length;
  if (chunk.length > remaining) {
    block.output += chunk.slice(0, remaining) + "\n[truncated]";
  } else {
    block.output += chunk;
  }
}

/** Commands running at least this long announce their completion (iTerm2's
 *  "alert on long-running job" behavior). Listeners decide visibility. */
const LONG_COMMAND_MS = 15_000;

/* eslint-disable no-control-regex */
const CONTROLS_AT_END = /(?:\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))+$/;
/** zsh's mark and row of spaces before each prompt (PROMPT_SP), and what other prompt hooks print after them. */
const PROMPT_PADDING = /(?<! )( +)\r( *)\r(?:\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|[\r\n])*$/;
/* eslint-enable no-control-regex */

/** The output without what zsh prints before the next prompt. The mark is as wide as the spaces that clear it. */
function withoutPromptPadding(output: string) {
  const padding = PROMPT_PADDING.exec(output);
  if (!padding) return output;
  let text = output.slice(0, padding.index);
  for (let columns = padding[2].length; columns > 0; ) {
    text = text.replace(CONTROLS_AT_END, "");
    if (!text || /[\r\n]$/.test(text)) break;
    const pair = /[\udc00-\udfff]$/.test(text);
    text = text.slice(0, pair ? -2 : -1);
    columns -= pair ? 2 : 1;
  }
  return padding[2] ? text.replace(CONTROLS_AT_END, "") : text;
}

export function endBlock(
  sessionId: string,
  blockId: string,
  exitCode: number,
  cwd: string,
): Block | null {
  const block = openBlock.get(sessionId);
  if (!block || block.id !== blockId) return null;
  block.open = false;
  block.output = withoutPromptPadding(block.output);
  block.exitCode = exitCode;
  block.cwd = cwd;
  block.finishedAt = Date.now();
  openBlock.delete(sessionId);
  notify(sessionId);
  const durationMs = block.finishedAt - block.startedAt;
  if (durationMs >= LONG_COMMAND_MS && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("tron:commandFinished", {
        detail: { sessionId, command: block.command, exitCode, durationMs },
      }),
    );
  }
  return block;
}

export function getBlocks(sessionId: string): Block[] {
  return sessionBlocks.get(sessionId) || [];
}

/** Most-recent N completed blocks, newest last. Used by the agent when
 *  building context — open blocks are excluded since their output is
 *  partial. */
export function getRecentCompletedBlocks(sessionId: string, n: number): Block[] {
  const all = sessionBlocks.get(sessionId) || [];
  const completed = all.filter((b) => !b.open);
  return completed.slice(-n);
}

/** Shells that say when a command starts and when their prompt is back. */
const telling = new Set<string>();
export const shellTells = (sessionId: string) => telling.has(sessionId);
/** For sure. A shell that does not tell may run anything. */
export const isAtPrompt = (sessionId: string) => telling.has(sessionId) && !openBlock.has(sessionId);

/** The command that runs in the foreground, as far as the shell says. */
export function runningCommand(sessionId: string): string | null {
  return openBlock.get(sessionId)?.command ?? null;
}

/** The number of that command, which it keeps once it has ended. */
export const runningId = (sessionId: string): string | null => openBlock.get(sessionId)?.id ?? null;

/** Since when it runs, or null. */
export const runningSince = (sessionId: string) => openBlock.get(sessionId)?.startedAt ?? null;

/** The page that the running command serves on its own computer, as far as it has said. */
export const runningPage = (sessionId: string): string | null => (openBlock.has(sessionId) && served.get(sessionId)?.url) || null;

/** For a screen that was not there when the command said it: what stands in the terminal since then. */
export function lookForPage(sessionId: string, shown: string): void {
  const command = runningCommand(sessionId);
  if (command === null || runningPage(sessionId)) return;
  const begun = shown.lastIndexOf(command.split("\n")[0].slice(0, 40));
  if (served.get(sessionId)?.hear(`${shown.slice(Math.max(0, begun))}\n`)) notify(sessionId);
}

/** A shell that shows its prompt again, or has ended, runs nothing, also when it did not say how the command went. */
export function forgetRunning(sessionId: string): void {
  const block = openBlock.get(sessionId);
  if (!block) return;
  block.open = false;
  block.finishedAt = Date.now();
  openBlock.delete(sessionId);
  notify(sessionId);
}

/** Goes on with the command that runs according to its shell: the mark from its start, and for how long it has been running. */
export function goOnWith(sessionId: string, mark: string, ms: number): void {
  const [, pid, index] = mark.split(";");
  const id = `${pid}-${index}`;
  if (openBlock.get(sessionId)?.id !== id) createBlockCapture(sessionId)(`\x1b]1337;${mark}\x07`);
  const block = openBlock.get(sessionId);
  if (block?.id === id) block.startedAt = Date.now() - ms;
}

export function clearBlocks(sessionId: string): void {
  sessionBlocks.delete(sessionId);
  openBlock.delete(sessionId);
  notify(sessionId);
}

export function subscribeBlocks(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const useRunning = <T,>(sessionId: string, read: (sessionId: string) => T): T =>
  useSyncExternalStore(
    (changed) => subscribeBlocks((id) => id === sessionId && changed()),
    () => read(sessionId),
  );
export const useRunningCommand = (sessionId: string) => useRunning(sessionId, runningCommand);
export const useRunningPage = (sessionId: string) => useRunning(sessionId, runningPage);
/** Tells two runs of the same command apart. */
export const runningBlock = (sessionId: string) => openBlock.get(sessionId)?.id ?? null;
export const useRunningBlock = (sessionId: string) => useRunning(sessionId, runningBlock);

/**
 * Parse before xterm batches writes. A command and its output can arrive in
 * the same PTY chunk, and a marker can straddle any two chunks. Decorations
 * still use xterm's OSC handlers so they follow the rendered cursor.
 */
export function createBlockCapture(sessionId: string) {
  const prefix = "\x1b]1337;Tron";
  let carry = "";
  return (chunk: string) => {
    const data = carry + chunk;
    carry = "";
    let pos = 0;
    while (pos < data.length) {
      const start = data.indexOf(prefix, pos);
      if (start === -1) {
        const escape = data.lastIndexOf("\x1b");
        if (escape >= pos && data.length - escape < prefix.length && prefix.startsWith(data.slice(escape))) {
          carry = data.slice(escape);
        }
        appendBlockOutput(sessionId, data.slice(pos, data.length - carry.length));
        break;
      }
      appendBlockOutput(sessionId, data.slice(pos, start));
      const rest = data.slice(start + prefix.length);
      const end = /\x07|\x1b\\/.exec(rest);
      if (!end) {
        // Never retain an unbounded unterminated OSC payload.
        if (rest.length < MAX_OUTPUT_BYTES) carry = data.slice(start);
        break;
      }
      pos = start + prefix.length + end.index + end[0].length;
      const [kind, pid, index, ...fields] = rest.slice(0, end.index).split(";");
      if (/^(?:Prompt|Block)/.test(kind)) telling.add(sessionId);
      if (kind === "Prompt") forgetRunning(sessionId);
      if (!/^\d+$/.test(pid) || !/^\d+$/.test(index)) continue;
      const id = pid + "-" + index;
      try {
        if (kind === "BlockStart" && fields.length) {
          startBlock(sessionId, id, decodeURIComponent(fields.join(";")));
        } else if (kind === "BlockEnd" && fields.length >= 2) {
          const code = Number(fields.shift());
          endBlock(sessionId, id, Number.isInteger(code) ? code : -1, decodeURIComponent(fields.join(";")));
        }
      } catch {
        // Malformed markers must not interrupt the output stream.
      }
    }
  };
}
