import type { IBufferCell, ITheme, Terminal } from "@xterm/xterm";

/** A stretch of one row that is drawn the same way. */
export interface Run {
  text: string;
  colour?: string;
  bold?: boolean;
  dim?: boolean;
}

const NAMES = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const;
const CUBE = [0, 95, 135, 175, 215, 255];

function paletteColour(index: number, theme: ITheme): string | undefined {
  if (index < 16) return theme[NAMES[index]];
  if (index >= 232) {
    const grey = 8 + (index - 232) * 10;
    return `rgb(${grey} ${grey} ${grey})`;
  }
  const at = index - 16;
  return `rgb(${CUBE[Math.floor(at / 36)]} ${CUBE[Math.floor(at / 6) % 6]} ${CUBE[at % 6]})`;
}

function colourOf(cell: IBufferCell, theme: ITheme): string | undefined {
  const value = cell.getFgColor();
  if (cell.isFgPalette()) return paletteColour(value, theme);
  if (cell.isFgRGB()) return `#${value.toString(16).padStart(6, "0")}`;
  return undefined;
}

/** The last rows that have something on them, in their colours. */
export function readRows(term: Terminal, count: number): Run[][] {
  const buffer = term.buffer.active;
  const theme = term.options.theme ?? {};
  const textAt = (y: number) => buffer.getLine(y)?.translateToString(true).trimEnd() ?? "";
  let end = buffer.baseY + term.rows - 1;
  while (end > 0 && !textAt(end)) end--;
  let start = Math.max(0, end - count + 1);
  while (start < end && !textAt(start)) start++;

  const rows: Run[][] = [];
  let cell: IBufferCell | undefined;
  for (let y = start; y <= end; y++) {
    const line = buffer.getLine(y);
    const runs: Run[] = [];
    const width = textAt(y).length;
    for (let x = 0; line && x < Math.min(line.length, width); x++) {
      cell = line.getCell(x, cell);
      if (!cell || cell.getWidth() === 0) continue;
      const text = cell.isInvisible() ? " " : cell.getChars() || " ";
      const colour = colourOf(cell, theme);
      const bold = !!cell.isBold();
      const dim = !!cell.isDim();
      const last = runs.at(-1);
      if (last && last.colour === colour && last.bold === bold && last.dim === dim) last.text += text;
      else runs.push({ text, colour, bold, dim });
    }
    rows.push(runs);
  }
  return rows;
}
