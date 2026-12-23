import { before, goOn, readFrom, startsOfColumns, type Piece, type Row, type Spot, type Stretch } from "./rows";

export interface PageLink extends Stretch {
  url: string;
}

const PLAIN = "A-Za-z0-9\\-._~:/?#\\[\\]@!$&()*+,;=%";
const ADDRESS = new RegExp(`(?<![A-Za-z0-9+.\\-])(?:https?|ftp):\\/\\/[${PLAIN}\\p{L}\\p{N}]+`, "giu");
const WEB_ENDINGS = "com|org|net|io|dev|ai|co|gg|sh|me|xyz|so|tv|us|uk|de|fr|jp|cn|in|ca|au|edu|gov|info|tech|cloud";
/** Without https:// only what has a path or begins with www. The rest may as well be a word. */
const SHORT = new RegExp(`(?<![A-Za-z0-9.\\-_/:@~\\\\])(?:www\\.(?:[a-z0-9-]+\\.)+[a-z]{2,}|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${WEB_ENDINGS})(?=\\/))(?![A-Za-z0-9\\-])(?:\\/[${PLAIN}\\p{L}\\p{N}]*)?`, "giu");
const LOCAL = new RegExp(`(?<![A-Za-z0-9.\\-_/:@\\[])(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1\\]):(\\d{2,5})(?!\\d)(?:\\/[${PLAIN}]*)?`, "gi");
/** The way git writes the address of a repository that also has a page. */
const REPOSITORY = /(?<![\w.-])git@((?:github|gitlab|bitbucket)\.(?:com|org)|codeberg\.org):([\w.~-]+(?:\/[\w.~-]+)+)/gi;

const count = (text: string, letter: string) => text.split(letter).length - 1;

/** What ends a sentence, or closes what was opened before the address. */
function withoutEnd(address: string): string {
  const last = address.at(-1) ?? "";
  const closes = (last === ")" && count(address, "(") < count(address, ")")) || (last === "]" && count(address, "[") < count(address, "]"));
  return closes || /[.,;:!?*]/.test(last) ? withoutEnd(address.slice(0, -1)) : address;
}

/**
 * Letters like those of Chinese are a part of it where a name in its path begins with them: /wiki/中文. In a text
 * without spaces the next word can follow as well: https://example.com/docs查看.
 */
function withoutProse(address: string): string {
  const [, start, path] = /^([a-z]+:\/\/[^/?#]*|[^/?#]*)(.*)$/is.exec(address)!;
  const host = /^([a-z]+:\/\/)?[\x21-\x7e]+/i.exec(start)?.[0] ?? "";
  if (host.length < start.length) return host;
  for (const { index } of path.matchAll(/(?<![^\x21-\x7e])[^\x21-\x7e]/g)) if (!/\w.*[/=#?&_+-]$/.test(path.slice(0, index))) return start + path.slice(0, index);
  return address;
}

interface Found {
  at: number;
  text: string;
  url: string;
}

const openable = (url: string) => url.replace(/^(https?:\/\/)0\.0\.0\.0(?=[:/?#]|$)/i, "$1localhost");

function addressesIn(text: string): Found[] {
  const found: Found[] = [];
  const add = (at: number, raw: string, urlOf: (text: string) => string) => {
    const it = withoutEnd(withoutProse(raw));
    if (/[^:/]$|\w[^:]*\/$/.test(it) && !found.some((one) => at < one.at + one.text.length && one.at < at + it.length)) found.push({ at, text: it, url: urlOf(it) });
  };
  for (const { 0: raw, index } of text.matchAll(ADDRESS)) add(index, raw, openable);
  for (const { 0: raw, 1: host, 2: path, index } of text.matchAll(REPOSITORY)) add(index, raw, () => `https://${host}/${withoutEnd(path).replace(/\.git$/, "")}`);
  for (const { 0: raw, index } of text.matchAll(SHORT)) add(index, raw, (it) => `https://${it}`);
  for (const { 0: raw, 2: port, index } of text.matchAll(LOCAL)) if (Number(port) <= 65535) add(index, raw, (it) => openable(`http://${it}`));
  return found;
}

/** A program leaves so much room at the right, for its margin or the line of a box. */
const MARGIN = 8;
const NEIGHBOURS = 10;
const TOKEN = new RegExp(`^[${PLAIN}\\p{L}\\p{N}]+`, "u");
/** What begins like this is something new. */
const NEW = /^(?:[a-z][\w+.-]*:\/\/|~\/|\.{1,2}\/|[A-Za-z]:[\\/]|www\.|[*\-+#]\s)/i;
/** Hardly any address ends with one of these. */
const OPEN_END = /[/?#=&%_.,:;~+-]$/;

const endCell = ({ cells, widths, text }: Row, to = text.length) => {
  const last = text.slice(0, to).trimEnd().length - 1;
  return last < 0 ? 0 : cells[last] + widths[last];
};

/** Whether the next row goes on with an address that reaches the end of this one, or only has the next words. */
function goesOn(rows: Row[], piece: Piece, cols: number): Piece | null {
  const next = goOn(rows, piece, "");
  if (!next) return null;
  const more = next.text.slice(piece.text.length);
  const token = TOKEN.exec(more)?.[0] ?? "";
  if (!token || NEW.test(more)) return null;
  const { row, at } = piece.spots.at(-1)!;
  const end = rows[row].cells[at] + rows[row].widths[at];
  const room = (piece.column.right ?? cols) - end;
  const alone = token.length === more.length;
  const plausible = alone || OPEN_END.test(piece.text) || /[\d/?#=&%_.~+-]/.test(token);
  if (room <= MARGIN) return plausible ? next : null;
  // It may have been broken where a part of it ends, because the next one had no room.
  const part = /^[^/?&]*[/?&]?/.exec(token)![0].length;
  if (OPEN_END.test(piece.text) && part > room) return plausible ? next : null;
  // In a narrow text several rows end at the same place.
  const beside = Array.from({ length: 2 * NEIGHBOURS + 1 }, (_, i) => rows[row - NEIGHBOURS + i]).filter((other, i) => other && i !== NEIGHBOURS);
  return (alone || OPEN_END.test(piece.text)) && beside.some((other) => endCell(other) === end) ? next : null;
}

/** So many rows an address takes at most. */
const ROWS = 12;

/** Reads on in the next rows as long as an address goes on there. */
function readAddress(rows: Row[], from: Spot, cols: number): Piece {
  let piece = readFrom(rows, from);
  for (;;) {
    const last = addressesIn(piece.text).at(-1);
    const after = last && piece.text.slice(last.at + last.text.length);
    if (after === undefined || !/^[.,;:!?*]*$/.test(after)) return piece;
    const next = goesOn(rows, piece, cols);
    if (!next || next.row - from.row > ROWS) return piece;
    // Only the word that goes on belongs to it.
    const end = piece.text.length + TOKEN.exec(next.text.slice(piece.text.length))![0].length;
    piece = { ...next, text: next.text.slice(0, end) };
    if (end < next.text.length) return piece;
  }
}

/** The pages that a row names, also where only a part of an address is in this row. */
export function findPages(rows: Row[], row: number, cols: number): PageLink[] {
  const found: PageLink[] = [];
  let first = row;
  while (first > 0 && rows[first - 1].wraps) first--;
  for (let at = Math.max(0, first - ROWS); at <= row; at++) {
    if (rows[at - 1]?.wraps) continue;
    for (const start of startsOfColumns(rows[at])) {
      const piece = readAddress(rows, { row: at, at: start }, cols);
      const { text } = piece;
      for (const one of addressesIn(text)) {
        const end = one.at + one.text.length;
        // The rest of it was cut off, and without that it would lead somewhere else. It may stand in full nearby.
        const isCut = /^(?:…|\.{3})/.test(text.slice(end));
        const url = isCut ? rows.flatMap((other) => addressesIn(other.text)).find(({ url }) => url.length > one.url.length && url.startsWith(one.url))?.url : one.url;
        if (url) found.push({ spots: piece.spots.slice(one.at, end), url });
      }
    }
  }
  return found.filter(({ spots }) => spots[0].row <= row && spots.at(-1)!.row >= row).sort((a, b) => before(a.spots[0], b.spots[0]));
}
