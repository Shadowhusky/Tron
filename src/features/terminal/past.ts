// What a terminal showed before this page was there. The computer with the shell keeps a picture of it, see
// shared/picture.cjs. What follows is for the places where nobody does: an older Tron, and a machine out of reach.
import { stripInputReportEnables } from "../../utils/terminalModes";

/* eslint-disable no-control-regex */
const OTHER_SCREEN = /\x1b\[\?(?:1049|1047|47)([hl])/;
const SIZE = /^\x1b\]1337;TronSize;(\d+);(\d+)\x07/;
/** Where programs put things before and after they use the other screen. */
const PLACING = /\x1b[78]|\x1b\[[su]|\x1b\[\d*;\d*[Hf]|\x1b\[\d*[HJr]|\x1b\[\?(?:25|12)[hl]|\x1b\[\?2004[hl]/g;
const QUESTIONS = /\x1b\[[?>]?[\d;]*[cn]/g;
const LINES = 100;

/** Up to the end of a program whose start is missing there is only what it drew. */
function withoutOtherScreen(history: string) {
  let text = "";
  let from = 0;
  let isOther = OTHER_SCREEN.exec(history)?.[1] === "l";
  for (const { index, 0: { length }, 1: kind } of history.matchAll(new RegExp(OTHER_SCREEN, "g"))) {
    if (!isOther) text += history.slice(from, index);
    from = index + length;
    isOther = kind === "h";
  }
  return isOther ? text : text + history.slice(from);
}

/** What can be printed again of all that a terminal has printed: at most the last `most` characters, in whole lines. */
export function printableAgain(all: string, onWindows: boolean, most = Infinity) {
  const history = all.length > most ? all.slice(all.indexOf("\n", all.length - most) + 1) : all;
  const text = withoutOtherScreen(history);
  // The console of Windows places nearly everything it prints.
  const flowing = onWindows ? text : text.replace(PLACING, "");
  if (text === history) return stripInputReportEnables(flowing.replace(QUESTIONS, ""));
  const plain = flowing
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "")
    .replace(/[^\n]*\r(?!\n)/g, "");
  const lines = plain.split(/\r?\n/).filter((line) => line.trim());
  return lines.length ? `${lines.slice(-LINES).join("\r\n")}\r\n` : "";
}

/** The picture that a session left with its size, or null when this is all it had printed. */
export function pictureIn(left: string) {
  const size = SIZE.exec(left);
  return size && { text: left.slice(size[0].length), cols: Number(size[1]), rows: Number(size[2]) };
}

export const withSize = ({ text, cols, rows }: { text: string; cols: number; rows: number }) => `\x1b]1337;TronSize;${cols};${rows}\x07${text}`;
