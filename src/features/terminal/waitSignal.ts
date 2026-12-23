import type { Terminal } from "@xterm/xterm";
import { IPC } from "../../constants/ipc";
import { forgetRunning } from "../../services/blocks";
import { readAgentTitle } from "../../services/programSays";
import { readWait, recordWait } from "../../services/terminalBuffer";
import { LONG_PAUSE, PAUSE, waitsFor } from "./waiting";

/** The arrow keys, the mouse, and pasted text in one piece. */
const KEY_MODES = new Set([1, 1000, 1002, 1003, 2004]);
const CURSOR = 25;
const ROWS = 4;
/** The next question of a program often follows its last answer at once. */
const FADE = 400;

/** The line with the cursor, put together again where it was too long for one row. */
function aroundCursor(term: Terminal) {
  const { baseY, cursorX, cursorY, getLine } = term.buffer.active;
  const row = baseY + cursorY;
  const text = (at: number, from?: number, to?: number) => term.buffer.active.getLine(at)?.translateToString(false, from, to) ?? "";
  let before = text(row, 0, cursorX);
  for (let at = row; at > row - ROWS && getLine.call(term.buffer.active, at)?.isWrapped; at--) before = text(at - 1) + before;
  return { row, before, behind: text(row, cursorX) };
}

/**
 * Notices when the program in front waits for keys or an answer, so whoever types reaches it.
 * Register it after the other handlers for OSC 1337: it lets them see every mark too.
 */
export function watchWaiting(term: Terminal, sessionId: string) {
  const modes = new Set<number>();
  let running = false;
  let cursorHidden = false;
  let askedIn = -1;
  let timers: ReturnType<typeof setTimeout>[] = [];
  let fading: ReturnType<typeof setTimeout> | undefined;

  const say = (wait: ReturnType<typeof readWait>) => {
    clearTimeout(fading);
    fading = undefined;
    recordWait(sessionId, wait);
  };
  const look = (quiet: number) => {
    const alternate = term.buffer.active.type === "alternate";
    const { row, before, behind } = aroundCursor(term);
    const front = { before, behind, alternate, agent: running && !!readAgentTitle(sessionId), takesKeys: running && modes.size > 0, cursorHidden: running && cursorHidden };
    const found = waitsFor(front, quiet);
    // Without the marks of a shell its own prompt looks like a question. Nobody else asks for a password.
    if (found && (running || alternate || found === "secret")) {
      askedIn = row;
      return say(found);
    }
    const was = readWait(sessionId);
    const stays = was === "keys" ? running && cursorHidden && quiet < LONG_PAUSE : row === askedIn;
    if (was && !stays) fading ??= setTimeout(say, FADE, null);
  };
  const rest = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  const begin = () => {
    running = true;
    cursorHidden = false;
    modes.clear();
  };
  const end = () => {
    running = false;
    rest();
    if (term.buffer.active.type === "normal") say(null);
  };

  const setModes = (on: boolean) => (params: (number | number[])[]) => {
    for (const mode of params.flat()) {
      if (mode === CURSOR) cursorHidden = !on;
      else if (KEY_MODES.has(mode)) modes[on ? "add" : "delete"](mode);
    }
    return false;
  };
  const handlers = [
    term.parser.registerCsiHandler({ prefix: "?", final: "h" }, setModes(true)),
    term.parser.registerCsiHandler({ prefix: "?", final: "l" }, setModes(false)),
    term.parser.registerOscHandler(1337, (data) => {
      if (data.startsWith("TronBlockStart;")) begin();
      else if (data.startsWith("TronBlockEnd;") || data === "TronPrompt") end();
      return false;
    }),
    term.onWriteParsed(() => {
      rest();
      look(0);
      if (running || term.buffer.active.type === "alternate" || readWait(sessionId)) timers = [PAUSE, LONG_PAUSE].map((ms) => setTimeout(look, ms, ms));
    }),
  ];
  const stopExit = window.electron?.ipcRenderer?.on?.(IPC.TERMINAL_EXIT, (exit?: { id?: string }) => {
    if (exit?.id !== sessionId) return;
    running = false;
    rest();
    say(null);
    forgetRunning(sessionId);
  });

  return {
    /** After the page was loaded again, a command runs that this terminal has not seen begin. */
    goesOn() {
      running = true;
      look(0);
    },
    dispose() {
      rest();
      for (const handler of handlers) handler.dispose();
      stopExit?.();
      say(null);
    },
  };
}
