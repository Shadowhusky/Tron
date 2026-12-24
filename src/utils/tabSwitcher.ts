import type { Tab } from "../types";

/**
 * Select a tab by 1-based index, with digit 0 mapping to the last tab
 * (matches browser Cmd+9 "last tab" convention but extended so that
 * the dedicated Cmd+0 slot always lands on the final tab regardless of
 * how many tabs are open). Returns null for empty input, negative or
 * >9 indices, or when the requested slot is past the end.
 */
export function selectTabByIndex(tabs: Tab[], digit: number): Tab | null {
  if (tabs.length === 0) return null;
  if (digit === 0) return tabs[tabs.length - 1];
  if (digit < 1 || digit > 9) return null;
  return tabs[digit - 1] ?? null;
}

/** Lines to look something up in. */
export interface Searchable {
  lines: string[];
  small: string;
}

export const searchable = (lines: string[]): Searchable => ({ lines, small: lines.join("\n").toLowerCase() });

/** The newest line with these words, the case aside. */
export function lastLineWith({ lines, small }: Searchable, words: string): string | undefined {
  const at = small.lastIndexOf(words.toLowerCase());
  if (at < 0) return undefined;
  let line = 0;
  for (let end = small.indexOf("\n"); end >= 0 && end < at; end = small.indexOf("\n", end + 1)) line++;
  return lines[line];
}

// ---------------------------------------------------------------------------
// Snippet extraction — concise preview of where a query matched
// ---------------------------------------------------------------------------

export interface ContextSnippet {
  /** Whitespace-collapsed text BEFORE the match (may include leading "…"). */
  prefix: string;
  /** The matched substring, original casing preserved. */
  match: string;
  /** Whitespace-collapsed text AFTER the match (may include trailing "…"). */
  suffix: string;
  /** True if the prefix was truncated and starts with "…". */
  prefixTruncated: boolean;
  /** True if the suffix was truncated and ends with "…". */
  suffixTruncated: boolean;
}

/**
 * Locate a query inside `text` and return a short, human-readable preview
 * centred on the match. Collapses runs of whitespace and newlines so the
 * snippet renders as a single line.
 *
 * @param text  source text (e.g. tab context)
 * @param query the substring to highlight; case-insensitive locate, but
 *              the original casing of the matched span is preserved
 * @param opts.window  total character budget for the prefix + match + suffix
 *                     (excluding ellipses). Default 80.
 *
 * Returns `null` if `text` or `query` is empty, or if the query isn't found.
 */
export function extractContextSnippet(
  text: string,
  query: string,
  opts: { window?: number } = {},
): ContextSnippet | null {
  if (!text || !query) return null;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx < 0) return null;

  const window = opts.window ?? 80;
  const matchEnd = idx + query.length;
  // Keep room for the match itself plus ~equal padding on either side.
  const pad = Math.max(0, Math.floor((window - query.length) / 2));

  let prefixStart = Math.max(0, idx - pad);
  let suffixEnd = Math.min(text.length, matchEnd + pad);

  const prefixTruncated = prefixStart > 0;
  const suffixTruncated = suffixEnd < text.length;

  // Try to start the prefix at a word boundary so we don't slice mid-word.
  if (prefixTruncated) {
    const slice = text.slice(prefixStart, idx);
    const ws = slice.search(/\S/); // first non-whitespace
    if (ws > 0) prefixStart += ws;
    // If we landed mid-word, walk forward to the next whitespace
    const beforeChar = text[prefixStart - 1];
    if (beforeChar && /\S/.test(beforeChar)) {
      const fwd = text.slice(prefixStart, idx).search(/\s/);
      if (fwd >= 0 && fwd < pad / 2) prefixStart += fwd + 1;
    }
  }
  if (suffixTruncated) {
    const slice = text.slice(matchEnd, suffixEnd);
    const back = slice.search(/\s\S*$/);
    if (back > 0) suffixEnd = matchEnd + back;
  }

  const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

  const rawPrefix = text.slice(prefixStart, idx);
  const rawSuffix = text.slice(matchEnd, suffixEnd);
  const matchText = text.slice(idx, matchEnd);

  let prefix = collapse(rawPrefix);
  let suffix = collapse(rawSuffix);
  // Preserve a single space between prefix/match and match/suffix when the
  // raw text had any whitespace there (so the rendered snippet isn't glued).
  if (rawPrefix.length > 0 && /\s$/.test(rawPrefix) && prefix.length > 0) {
    prefix = prefix + " ";
  }
  if (rawSuffix.length > 0 && /^\s/.test(rawSuffix) && suffix.length > 0) {
    suffix = " " + suffix;
  }

  if (prefixTruncated && prefix.length > 0) prefix = "…" + prefix;
  if (suffixTruncated && suffix.length > 0) suffix = suffix + "…";

  return { prefix, match: matchText, suffix, prefixTruncated, suffixTruncated };
}
