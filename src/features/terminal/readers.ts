import type { Terminal } from "@xterm/xterm";
import {
  registerLineReader,
  registerRowReader,
  registerScreenBufferReader,
  registerScrollReader,
  registerSelectionReader,
  registerViewportTextReader,
  unregisterLineReader,
  unregisterRowReader,
  unregisterScreenBufferReader,
  unregisterScrollReader,
  unregisterSelectionReader,
  unregisterViewportTextReader,
} from "../../services/terminalBuffer";
import { smartUnwrapSelection } from "../../utils/textUnwrap";
import { readRows } from "./miniScreen";
import { wholeLines } from "./wholeLines";

/** The last `count` lines with text, and how many of them are above the screen. Empty rows below the prompt of a tall new terminal do not count. */
function lastLines(term: Terminal, count: number) {
  const buffer = term.buffer.active;
  let end = buffer.length;
  while (end > buffer.baseY + buffer.cursorY + 1 && !buffer.getLine(end - 1)?.translateToString(true).trim()) end--;
  const from = Math.max(0, end - count);
  const lines: string[] = [];
  for (let i = from; i < end; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  return { text: lines.join("\n"), above: Math.max(0, buffer.baseY - from) };
}

function rowsOnScreen(term: Terminal) {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let i = buffer.viewportY; i < buffer.viewportY + term.rows; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
  return lines.join("\n");
}

/** What the rest of Tron reads of a terminal. It asks the terminal, never the page: drawn with WebGL, there is no text in it. */
export function registerReaders(sessionId: string, term: Terminal) {
  registerLineReader(sessionId, () => wholeLines(term.buffer.active));
  registerRowReader(sessionId, (count) => readRows(term, count));
  registerScreenBufferReader(sessionId, (count) => lastLines(term, count));
  // Text that a program wrapped at the width of the screen is copied as the lines it was.
  registerSelectionReader(sessionId, () => smartUnwrapSelection(term.getSelection(), term.cols));
  registerViewportTextReader(sessionId, () => rowsOnScreen(term));
  registerScrollReader(sessionId, () => ({ top: term.buffer.active.viewportY, bottom: term.buffer.active.baseY, cols: term.cols }));
  return () => {
    unregisterLineReader(sessionId);
    unregisterRowReader(sessionId);
    unregisterScreenBufferReader(sessionId);
    unregisterSelectionReader(sessionId);
    unregisterViewportTextReader(sessionId);
    unregisterScrollReader(sessionId);
  };
}
