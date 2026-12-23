import { endOfColumn, type Row, type Spot } from "./rows";

/** What stands inside of names. Everything else comes before or after one. */
const INNER = /[\p{L}\p{M}\p{N}_\-./\\~+%#$]/u;
/** Languages that put no space between words, so a path can follow a letter. */
const DENSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const OPENS = /^(?:[\p{L}\p{N}_./\\~$@…[({]|\+\p{L})/u;
/** So many characters after its start a path has its first slash, or it has none. */
const NEAR = 120;
const WORDS = 4;
/** No name of a folder has these, apart from a drive and the start of an address. */
const NEVER = /[:*?"<>|=;,]/;
const DRIVE = /^(?:[A-Za-z]|file):$/i;

/** Before a name that somebody has cut at its front stand dots. */
export const CUT = /^(?:…|\.{3})[\\/]?/;

const HAS_ENDING = /^\.?[^\s/\\:]*\.[\p{L}\p{N}_-]*[\p{L}_][\p{L}\p{N}_-]*/u;
/** Files that people know by a name without an ending. */
export const KNOWN = /^(?:Makefile|Dockerfile|Containerfile|Vagrantfile|Procfile|Gemfile|Rakefile|Podfile|Brewfile|Justfile|LICENSE|README|CHANGELOG|AUTHORS|CODEOWNERS|\.[\p{L}][\p{L}\p{N}_-]*)(?![\p{L}\p{N}_./\\-])/u;

/** Whether the text can be a path: its first slash is near, it is the name of a file, or its front was cut off. */
function isLikely(text: string, lists: boolean): boolean {
  if (CUT.test(text)) return true;
  const slash = text.slice(0, NEAR).search(/[\\/]/);
  const head = text.slice(0, Math.max(0, slash));
  if (slash >= 0 && (DRIVE.test(head) || (!NEVER.test(head) && (head.match(/\s+/g)?.length ?? 0) < WORDS))) return true;
  return KNOWN.test(text) || (lists ? /^[\p{L}\p{N}_]/u.test(text) : HAS_ENDING.test(text));
}

/** Where a path may begin in a row. With `lists` every word may be a file. */
export function startsIn(rows: Row[], row: number, lists = false): Spot[] {
  const { text, wraps } = rows[row];
  const whole = wraps ? text + (rows[row + 1]?.text ?? "") : text;
  const goesOn = !!rows[row + 1]?.text.trim();
  const found: Spot[] = [];
  for (let at = 0; at < text.length; at++) {
    const last = at ? text[at - 1] : (rows[row - 1]?.wraps && rows[row - 1].text.at(-1)) || " ";
    if ((INNER.test(last) && !DENSE.test(last)) || !OPENS.test(text.slice(at, at + 3))) continue;
    // The last word of a row can be the start of a longer name.
    const isLast = goesOn && !wraps && /^[^\s:;,"'`]+\s*$/.test(text.slice(at, endOfColumn(rows[row], at)));
    if (isLast || isLikely(whole.slice(at), lists)) found.push({ row, at });
  }
  return found;
}
