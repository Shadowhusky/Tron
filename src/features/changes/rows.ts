import type changes from "../../../shared/changes.cjs";

export type Sign = "+" | "-" | " ";

/** A line as a comment keeps it: with its sign, its numbers before and now, and its text. */
export interface Quoted {
  sign: Sign;
  was?: number;
  is?: number;
  text: string;
}

export interface Note {
  id: string;
  path: string;
  lines: Quoted[];
  text: string;
}

interface Base {
  key: string;
  path: string;
}
export interface LineRow extends Base, Quoted {
  kind: "line";
  /** What differs from the line it pairs with. */
  words?: [number, number];
}
export interface FileRow extends Base {
  kind: "file";
  file: changes.ChangedFile | null;
  open: boolean;
  /** Width of the longest number. */
  digits: number;
}
export interface GapRow extends Base {
  kind: "gap";
  /** Number of the first line that is not shown. */
  start: number;
  count: number;
}
export interface NoteRow extends Base {
  kind: "note";
  note: Note;
  /** Its line is gone, so it stands at the head of the file and quotes it. */
  gone: boolean;
}
export interface PlainRow extends Base {
  kind: "end" | "binary" | "large" | "ask" | "space" | "before";
}
export type Row = LineRow | FileRow | GapRow | NoteRow | PlainRow;

const SHARED = 0.4;

const lowSurrogate = (text: string, at: number) => /[\uDC00-\uDFFF]/.test(text[at] ?? "");

/** The part of a line that differs from the line it pairs with, when enough of the two are the same. */
export function differing(line: string, other: string): [number, number] | undefined {
  let start = 0;
  while (start < line.length && line[start] === other[start]) start++;
  let back = 0;
  while (back < line.length - start && back < other.length - start && line[line.length - 1 - back] === other[other.length - 1 - back]) back++;
  if (start + back < line.length * SHARED || start + back >= line.length) return undefined;
  let end = line.length - back;
  if (lowSurrogate(line, start)) start--;
  if (lowSurrogate(line, end)) end++;
  return [start, end];
}

export const lineKey = (path: string, { sign, was, is }: Pick<Quoted, "sign" | "was" | "is">) => `${path}\0${sign}${was ?? ""}:${is ?? ""}`;
export const gapKey = (path: string, start: number) => `${path}\0gap${start}`;

const nameOf = (path: string) => path.split("/").at(-1) ?? path;

/** The numbers the lines have now, or the ones they had when they are gone. */
function numbersOf(lines: Quoted[]): { gone: boolean; text: string; many: boolean } | null {
  const now = lines.flatMap((line) => (line.is ? [line.is] : []));
  const numbers = now.length ? now : lines.flatMap((line) => (line.was ? [line.was] : []));
  if (!numbers.length) return null;
  const low = Math.min(...numbers);
  const high = Math.max(...numbers);
  return { gone: !now.length, text: low === high ? `${low}` : `${low}–${high}`, many: low !== high };
}

/** "cart.ts 9–10": the file and the numbers it has now. Lines that are gone go by the numbers they had. */
export function labelOf(path: string, lines: Quoted[]): string {
  const numbers = numbersOf(lines);
  if (!numbers) return nameOf(path);
  return numbers.gone ? `${nameOf(path)}, removed ${numbers.text}` : `${nameOf(path)} ${numbers.text}`;
}

function whereOf(path: string, lines: Quoted[]): string {
  const numbers = numbersOf(lines);
  if (!numbers) return path;
  return `${path}, ${numbers.gone ? "removed " : ""}${numbers.many ? "lines" : "line"} ${numbers.text}`;
}

/** Where a note belongs: the same line, nearest to where it was. */
function findLine(rows: LineRow[], note: Note): LineRow | undefined {
  const last = note.lines.at(-1);
  if (!last) return undefined;
  const at = (row: Quoted) => (last.sign === "-" ? (row.was ?? 0) : (row.is ?? 0));
  let best: LineRow | undefined;
  for (const row of rows)
    if (row.sign === last.sign && row.text === last.text && (!best || Math.abs(at(row) - at(last)) < Math.abs(at(best) - at(last)))) best = row;
  return best;
}

function linesOf(path: string, hunks: changes.Hunk[], shown: Map<string, string[]>): { rows: Row[]; digits: number } {
  const rows: Row[] = [];
  let next = 1;
  let high = 0;
  const context = (text: string, was: number, is: number): LineRow => ({ kind: "line", key: lineKey(path, { sign: " ", was, is }), path, sign: " ", was, is, text });
  for (const hunk of hunks) {
    const hidden = hunk.is - next;
    if (hidden > 0) {
      const lines = shown.get(gapKey(path, next));
      const shift = hunk.was - hunk.is;
      if (lines) lines.slice(0, hidden).forEach((text, i) => rows.push(context(text, next + i + shift, next + i)));
      else rows.push({ kind: "gap", key: gapKey(path, next), path, start: next, count: hidden });
    }
    let was = hunk.was;
    let is = hunk.is;
    const removed = hunk.lines.filter((line) => line[0] === "-").length;
    hunk.lines.forEach((line, i) => {
      if (line === "\\") {
        rows.push({ kind: "end", key: `${path}\0end${was}:${is}`, path });
        return;
      }
      const sign = (line[0] === "+" || line[0] === "-" ? line[0] : " ") as Sign;
      const text = line.slice(1);
      const row: LineRow = { kind: "line", key: "", path, sign, text };
      if (sign !== "+") row.was = was++;
      if (sign !== "-") row.is = is++;
      row.key = lineKey(path, row);
      if (removed === 1) {
        const other = sign === "-" ? hunk.lines[i + 1] : sign === "+" ? hunk.lines[i - 1] : undefined;
        if (other?.[0] === (sign === "-" ? "+" : "-")) row.words = differing(text, other.slice(1));
      }
      rows.push(row);
    });
    next = is;
    high = Math.max(high, is - 1);
  }
  return { rows, digits: Math.max(2, String(high).length) };
}

interface Shape {
  /** Files that are folded. */
  closed: Set<string>;
  /** Lines of gaps that were opened, by the key of the gap. */
  shown: Map<string, string[]>;
  notes: Note[];
}

/** Everything the sheet shows, one row after the other. Notes stand under their line, or at the head of their file. */
export function rowsOf(files: changes.ChangedFile[], { closed, shown, notes }: Shape): Row[] {
  const rows: Row[] = [];
  const placed = new Set<string>();
  const byPath = new Map<string, Note[]>();
  for (const note of notes) byPath.set(note.path, [...(byPath.get(note.path) ?? []), note]);

  for (const file of files) {
    const own = byPath.get(file.path) ?? [];
    own.forEach((note) => placed.add(note.id));
    const { rows: lines, digits } = file.hunks ? linesOf(file.path, file.hunks, shown) : { rows: [], digits: 2 };
    const open = !closed.has(file.path);
    rows.push({ kind: "file", key: `${file.path}\0file`, path: file.path, file, open, digits });
    if (!open) continue;

    const under = new Map<string, Note[]>();
    const gone: Note[] = [];
    const candidates = lines.filter((row): row is LineRow => row.kind === "line");
    for (const note of own) {
      const line = findLine(candidates, note);
      if (line) under.set(line.key, [...(under.get(line.key) ?? []), note]);
      else gone.push(note);
    }
    for (const note of gone) rows.push({ kind: "note", key: `note${note.id}`, path: file.path, note, gone: true });

    if (file.binary) rows.push({ kind: "binary", key: `${file.path}\0binary`, path: file.path });
    else if (file.large) rows.push({ kind: "large", key: `${file.path}\0large`, path: file.path });
    else if (!file.hunks) rows.push({ kind: "ask", key: `${file.path}\0ask`, path: file.path });
    for (const row of lines) {
      rows.push(row);
      for (const note of under.get(row.key) ?? []) rows.push({ kind: "note", key: `note${note.id}`, path: file.path, note, gone: false });
    }
    rows.push({ kind: "space", key: `${file.path}\0space`, path: file.path });
  }

  const away = notes.filter((note) => !placed.has(note.id));
  return [...away.map((note): NoteRow => ({ kind: "note", key: `note${note.id}`, path: note.path, note, gone: true })), ...rows];
}

const COMMENTS = "Address these comments on the changes:";

/** The text that goes out: what was typed, then every comment with the lines it is about. */
export function composeRequest(notes: Note[], typed: string): string {
  const parts = notes.map(({ path, lines, text }) => {
    const quote = lines.map((line) => `${line.sign}${line.text}`).join("\n");
    return `${whereOf(path, lines)}\n\`\`\`diff\n${quote}\n\`\`\`\n${text.trim()}`;
  });
  return [typed.trim(), COMMENTS, ...parts].filter(Boolean).join("\n\n");
}

/** What a person reads of a request: with comments, their own words and not the lines that go along for the model. */
export function headingOf(request: string): string {
  const at = request.indexOf(COMMENTS);
  if (at < 0) return request;
  const comments = request.slice(at).matchAll(/\n```diff\n[\s\S]*?\n```\n([\s\S]*?)(?=\n\n[^\n]+\n```diff\n|$)/g);
  return [request.slice(0, at), ...[...comments].map(([, text]) => text)].map((text) => text.trim()).filter(Boolean).join("\n") || request;
}
