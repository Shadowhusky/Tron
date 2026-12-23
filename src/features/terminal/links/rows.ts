/** A row of a terminal as text. */
export interface Row {
  text: string;
  /** For each character of the text its first cell, and how many it takes. */
  cells: number[];
  widths: number[];
  /** The terminal itself has broken the line here, so the next row goes on with it. */
  wraps: boolean;
}

/** A character on the screen. */
export interface Spot {
  row: number;
  at: number;
}

/** A part of a row between two vertical lines, or all of it. */
interface Column {
  from: number;
  to: number;
  /** The cells of these lines. */
  left?: number;
  right?: number;
}

/** Text that may stand in several rows, with the place of each of its characters. */
export interface Piece {
  text: string;
  spots: Spot[];
  /** It reaches the end of this column, so it may go on in the next row. */
  row: number;
  column: Column;
}

/** The letters of a link. */
export interface Stretch {
  spots: Spot[];
}

const BAR = /[│┃║▏▎▍▌▐▕┆┊╎]/;
/** A pipe is one only where it stands alone, as in a table. */
const isBar = (text: string, at: number) => BAR.test(text[at]) || (text[at] === "|" && !/\S/.test(text[at - 1] ?? " ") && !/\S/.test(text[at + 1] ?? " "));

export function makeRow(cells: { chars: string; width: number }[], wraps = false): Row {
  const row: Row = { text: "", cells: [], widths: [], wraps };
  cells.forEach(({ chars, width }, cell) => {
    if (width === 0) return;
    const text = chars || " ";
    row.text += text;
    for (let i = 0; i < text.length; i++) {
      row.cells.push(cell);
      row.widths.push(width);
    }
  });
  return row;
}

export function endOfColumn({ text }: Row, at: number): number {
  while (at < text.length && !isBar(text, at)) at++;
  return at;
}

/** Where the text of each column begins. */
export function startsOfColumns(row: Row): number[] {
  const starts: number[] = [];
  for (let at = 0; at < row.text.length; at = endOfColumn(row, at) + 1) if (!isBar(row.text, at)) starts.push(at);
  return starts;
}

function columnAt(row: Row, at: number): Column {
  const { text, cells } = row;
  let from = at;
  while (from > 0 && !isBar(text, from - 1)) from--;
  const to = endOfColumn(row, at);
  return { from, to, left: from > 0 ? cells[from - 1] : undefined, right: to < text.length ? cells[to] : undefined };
}

/** The same column in the next row, or nothing when the lines end there. */
function columnBelow(row: Row | undefined, { left, right }: Column): Column | null {
  if (!row) return null;
  if (left === undefined && right === undefined) return { from: 0, to: row.text.length };
  const barAt = (cell: number) => {
    const at = row.cells.indexOf(cell);
    return at >= 0 && isBar(row.text, at) ? at : -1;
  };
  const from = left === undefined ? 0 : barAt(left) + 1;
  const to = right === undefined ? row.text.length : barAt(right);
  return (left !== undefined && !from) || to < 0 ? null : { from, to, left, right };
}

/** What programs draw in front of text that belongs together. */
const GUTTER = /^[\s⎿└├─]*/;

/** Reads from a character on to the end of its line, as far as the terminal itself has wrapped it. */
export function readFrom(rows: Row[], { row, at }: Spot): Piece {
  const piece: Piece = { text: "", spots: [], row, column: columnAt(rows[row], at) };
  add(piece, rows, row, at, piece.column.to);
  return piece;
}

function add(piece: Piece, rows: Row[], first: number, from: number, to: number) {
  for (let row = first, at = from, end = to; ; row++, at = 0, end = rows[row].text.length) {
    piece.text += rows[row].text.slice(at, end);
    for (; at < end; at++) piece.spots.push({ row, at });
    piece.row = row;
    if (!rows[row].wraps || end < rows[row].text.length || !rows[row + 1]) break;
  }
  piece.text = piece.text.trimEnd();
  piece.spots.length = piece.text.length;
}

/** Goes on in the next row, where a program has broken the line: inside a word, or at a space that is gone since then. */
export function goOn(rows: Row[], piece: Piece, join: "" | " "): Piece | null {
  const row = piece.row + 1;
  const column = columnBelow(rows[row], piece.column);
  if (!column || !piece.spots.length) return null;
  const from = column.from + GUTTER.exec(rows[row].text.slice(column.from, column.to))![0].length;
  if (from >= column.to || !rows[row].text.slice(from, column.to).trim()) return null;
  const longer: Piece = { text: piece.text + join, spots: [...piece.spots], row, column };
  if (join) longer.spots.push(piece.spots.at(-1)!);
  const start = longer.text.length;
  const rest: Piece = { text: "", spots: [], row, column };
  add(rest, rows, row, from, column.to);
  longer.text = longer.text.slice(0, start) + rest.text;
  longer.spots.push(...rest.spots);
  longer.row = rest.row;
  return longer;
}

/** The same text with some of it written in another way. Each `pattern` becomes what `as` says, in the same place. */
export function rewrite(piece: Piece, pattern: RegExp, as: (found: RegExpExecArray) => string): Piece {
  const next: Piece = { ...piece, text: "", spots: [] };
  let at = 0;
  for (const found of piece.text.matchAll(pattern)) {
    const text = as(found);
    next.text += piece.text.slice(at, found.index) + text;
    next.spots.push(...piece.spots.slice(at, found.index), ...Array.from({ length: text.length }, (_, i) => piece.spots[found.index + (i === text.length - 1 ? found[0].length - 1 : 0)]));
    at = found.index + found[0].length;
  }
  next.text += piece.text.slice(at);
  next.spots.push(...piece.spots.slice(at));
  return next;
}

export const before = (a: Spot, b: Spot) => a.row - b.row || a.at - b.at;
