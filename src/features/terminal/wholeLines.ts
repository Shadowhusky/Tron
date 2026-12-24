import type { IBuffer } from "@xterm/xterm";

/** The rows from `from` up to `to` as text, with every line that the terminal has wrapped in one piece. */
export function wholeLines(buffer: IBuffer, from = 0, to = buffer.length): string[] {
  const lines: string[] = [];
  for (let row = from; row < to; row++) {
    const line = buffer.getLine(row);
    if (!line) break;
    const text = line.translateToString(!buffer.getLine(row + 1)?.isWrapped);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines;
}
