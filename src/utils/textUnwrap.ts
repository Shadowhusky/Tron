/**
 * Pure helpers that reconstruct logical text from the terminal's visual grid.
 *
 * TUI renderers (Claude Code's ink, aider, etc.) HARD-wrap their output: they
 * write a real newline at the render width and pad lines with literal spaces,
 * so every visual row is a separate buffer line (isWrapped=false). xterm's
 * getSelection() and link detection only re-join rows xterm soft-wrapped
 * itself, which makes copied paragraphs break mid-sentence (with trailing
 * padding + indents) and splits wrapped URLs/paths into dead fragments. Upstream:
 * anthropics/claude-code#48037/#18170/#25861, wavetermdev/waveterm#3288.
 *
 * The core heuristic is the word-wrap invariant: a wrapper only breaks a line
 * when the next word would not fit. So row i was wrapped onto row i+1 iff
 *   width(trimEnd(row_i)) + 1 + width(firstToken(row_i+1)) > cols
 * or row i is cut flush at exactly `cols` (mid-word/URL/CJK cut). Everything
 * here is pure and unit-tested.
 */
/** Rough wide-char detection: CJK unified/ext, kana, hangul, fullwidth forms,
 *  CJK punctuation. Enough for width heuristics; not a full wcwidth. */
const WIDE_CHAR_RE =
  /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

/** Visual column width of a string (wide chars count 2). */
export function visualWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += WIDE_CHAR_RE.test(ch) ? 2 : 1;
  return w;
}

/** Visual width of the first non-space token (leading indent ignored). */
export function firstTokenWidth(s: string): number {
  const m = s.match(/^\s*(\S+)/);
  return m ? visualWidth(m[1]) : 0;
}

/** Lines that start a new semantic block must never be merged into the
 *  previous line: bullets, box-drawing, prompts, headers, blanks. */
const BLOCK_START_RE = /^[⏺●○◦•▪‣✓✗✔✘\-*+│┃╭╰╮╯├└┌┐$%>#]/;

export function isBlockStart(line: string): boolean {
  const t = line.trim();
  return t.length === 0 || BLOCK_START_RE.test(t);
}

/** Word-wrap invariant: true when row `line` must have been wrapped onto
 *  `next` by a width-`cols` word-wrapper (next's first word wouldn't fit). */
function wrapInvariant(lineTrimmed: string, next: string, cols: number): boolean {
  const ftw = firstTokenWidth(next);
  if (ftw === 0) return false;
  return visualWidth(lineTrimmed) + 1 + ftw > cols;
}

/** True when the row is cut flush at exactly the terminal width — a mid-word
 *  cut (long URLs, CJK) that must be re-joined without a space. */
function isFlushCut(lineTrimmed: string, cols: number): boolean {
  return visualWidth(lineTrimmed) === cols;
}

/**
 * Clean up a terminal selection for the clipboard:
 *  - strip trailing padding spaces on every line (ink paints them as content)
 *  - re-join hard-wrapped paragraph lines using the word-wrap invariant.
 * Joins are conservative: the continuation must be INDENTED (claude-style
 * gutter alignment) and not a new bullet/box/prompt block — so near-full but
 * independent lines (git log, ls) are never merged. Flush cuts (exactly cols)
 * join without a space and allow unindented continuations.
 */
export function smartUnwrapSelection(text: string, cols: number): string {
  if (!text) return text;
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+$/, ""));
  if (lines.length === 1 || !cols || cols <= 0) return lines.join("\n");

  const out: string[] = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.length > 0) {
      if (isFlushCut(prev, cols) && line.trim().length > 0 && !isBlockStart(line)) {
        out[out.length - 1] = prev + line.replace(/^\s+/, "");
        continue;
      }
      const indented = /^\s/.test(line);
      if (indented && !isBlockStart(line) && wrapInvariant(prev, line, cols)) {
        out[out.length - 1] = prev + " " + line.replace(/^\s+/, "");
        continue;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}
