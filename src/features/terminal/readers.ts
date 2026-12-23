import type { Terminal } from "@xterm/xterm";
import {
  registerRowReader,
  registerScreenBufferReader,
  registerScrollReader,
  registerSelectionReader,
  registerViewportTextReader,
  unregisterRowReader,
  unregisterScreenBufferReader,
  unregisterScrollReader,
  unregisterSelectionReader,
  unregisterViewportTextReader,
} from "../../services/terminalBuffer";
import { smartUnwrapSelection } from "../../utils/textUnwrap";
import { readRows } from "./miniScreen";

/** The last `count` lines with text. Empty rows below the prompt of a tall new terminal do not count. */
function lastLines(term: Terminal, count: number) {
  const buffer = term.buffer.active;
  let end = buffer.length;
  while (end > buffer.baseY + buffer.cursorY + 1 && !buffer.getLine(end - 1)?.translateToString(true).trim()) end--;
  const lines: string[] = [];
  for (let i = Math.max(0, end - count); i < end; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  return lines.join("\n");
}

function rowsOnScreen(term: Terminal) {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let i = buffer.viewportY; i < buffer.viewportY + term.rows; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
  return lines.join("\n");
}

/** What the rest of Tron reads of a terminal. It asks the terminal, never the page: drawn with WebGL, there is no text in it. */
export function registerReaders(sessionId: string, term: Terminal) {
  registerRowReader(sessionId, (count) => readRows(term, count));
  registerScreenBufferReader(sessionId, (count) => lastLines(term, count));
  // Text that a program wrapped at the width of the screen is copied as the lines it was.
  registerSelectionReader(sessionId, () => smartUnwrapSelection(term.getSelection(), term.cols));
  registerViewportTextReader(sessionId, () => rowsOnScreen(term));
  registerScrollReader(sessionId, () => ({ top: term.buffer.active.viewportY, bottom: term.buffer.active.baseY, cols: term.cols }));
  return () => {
    unregisterRowReader(sessionId);
    unregisterScreenBufferReader(sessionId);
    unregisterSelectionReader(sessionId);
    unregisterViewportTextReader(sessionId);
    unregisterScrollReader(sessionId);
  };
}
