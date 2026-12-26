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

type Rgb = number[];
const hex = (rgb: Rgb) => `#${rgb.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
const rgbOf = (colour: string): Rgb => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));

function paletteColour(index: number, theme: ITheme): string | undefined {
  if (index < 16) return theme[NAMES[index]];
  if (index >= 232) return hex(Array(3).fill(8 + (index - 232) * 10));
  const at = index - 16;
  return hex([CUBE[Math.floor(at / 36)], CUBE[Math.floor(at / 6) % 6], CUBE[at % 6]]);
}

const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((part) => (part /= 255) <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const readable = new Map<string, string>();
const MOST_KNOWN = 2_000;
/** Darker by a tenth until it can be read on this background, as xterm does it with `minimumContrastRatio`. */
function toRead(colour: string, background: string, least: number): string {
  const key = `${colour} ${background} ${least}`;
  let known = readable.get(key);
  if (known === undefined) {
    let rgb = rgbOf(colour);
    while (contrast(rgb, rgbOf(background)) < least && rgb.some(Boolean)) rgb = rgb.map((part) => part - Math.ceil(part * 0.1));
    if (readable.size > MOST_KNOWN) readable.clear();
    readable.set(key, (known = hex(rgb)));
  }
  return known;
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
  const { theme = {}, minimumContrastRatio: least = 1 } = term.options;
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
      const own = colourOf(cell, theme);
      const colour = own && least > 1 ? toRead(own, theme.background!, least) : own;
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
