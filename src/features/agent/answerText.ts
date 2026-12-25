import DOMPurify from "dompurify";
import { Marked, type Token } from "marked";

/** `[Sales (May).pdf](Sales (May).pdf)`. A space ends an address, and models forget that when they link a file. */
const SPACED_LINK = /^\[([^\]\n]+)\]\((?!<|\S+\s+["'])((?:[^()\n]|\([^()\n]*\))+)\)/;
const IS_FILE = /\s.*(?:[\\/]|\.\w{1,8}(?::\d+){0,2}$)|[\\/].*\s/;

const marked = new Marked({
  breaks: true,
  gfm: true,
  renderer: { checkbox: ({ checked }) => (checked ? "✓ " : "○ ") },
  // Models also link files, by their path.
  walkTokens(token) {
    if (token.type === "link" && !/^(?:[a-z][\w+.-]+:|#)/i.test(token.href)) token.href = `file://${token.href}`;
  },
  extensions: [{
    name: "link",
    level: "inline",
    start: (text) => text.indexOf("["),
    tokenizer(text) {
      const [raw, words, href] = SPACED_LINK.exec(text) ?? [];
      return raw && IS_FILE.test(href) ? { type: "link", raw, href, text: words, tokens: this.lexer.inlineTokens(words) } : undefined;
    },
  }],
});

export type Block = Token;

export interface AnswerBlocks {
  blocks: Block[];
  /** How many link addresses the text has defined. A new one can complete a link further up. */
  links: number;
}

const count = (text: string, mark: RegExp) => text.match(mark)?.length ?? 0;

/** A line that only holds the mark of a list, a heading, a quote or a rule. A lone dash would turn the text above into a heading. */
const BARE_MARK = /(^|\n)[ \t]*(?:[-*_=+]+|\d+[.)]?|#{1,6}|>|`{1,2}|~{1,2})[ \t]*$/;
const OPENING_FENCE = /(^|\n)[ \t]*(?:```|~~~)[^\n]*$/;
/** The first lines of a table. Until the second one is there, it is text with strokes in it. */
const HALF_TABLE = /(?:^|\n)[ \t]*\|[^\n]*(?:\n[ \t]*\|?[-:| \t]*)?$/;
const OPEN_EMPHASIS = /(?:^|[\s(])\*(?![\s*])[^*]*$/;

/** Closes what is still being written, so half a link or a lone ** never shows, and nothing turns into something else. */
export function closeEnds(text: string): string {
  if (count(text, /^\s*(?:```|~~~)/gm) % 2) return text.replace(OPENING_FENCE, "");
  const bare = text.replace(BARE_MARK, "");
  if (bare !== text) return bare;
  const table = HALF_TABLE.exec(text);
  // A later row stands under another one.
  if (table && !/(?:^|\n)[ \t]*\|[^\n]*$/.test(text.slice(0, table.index))) return text.slice(0, table.index);

  const at = text.lastIndexOf("\n") + 1;
  // Marks with nothing behind them yet.
  let line = text.slice(at).replace(/(^|[\s(])\*+$/, "$1");
  // Marks only close right behind a word.
  const close = (mark: string) => `${line.trimEnd()}${mark}`;
  if (count(line, /`/g) % 2) line = line.endsWith("`") ? line.slice(0, -1) : `${line}\``;
  else line = line.replace(/\[([^\]]*)(?:\](?:\([^)]*)?)?$/, "$1");
  if (count(line, /\*\*/g) % 2) {
    if (line.endsWith("**")) line = line.slice(0, -2);
    else {
      line = line.replace(/\*$/, "");
      line = close("**");
    }
  } else if (OPEN_EMPHASIS.test(line)) line = close("*");
  return text.slice(0, at) + line;
}

export function readAnswer(text: string): AnswerBlocks {
  const tokens = marked.lexer(text);
  marked.walkTokens(tokens, marked.defaults.walkTokens!);
  return {
    blocks: tokens.filter((t) => t.type !== "space" && t.type !== "def"),
    links: Object.keys(tokens.links).length,
  };
}

// Terminal excerpts and answers may contain any markup. Only the formatting and links shown here get through.
const ALLOWED = {
  ALLOWED_TAGS: ["p", "br", "em", "strong", "del", "ul", "ol", "li", "a", "pre", "code", "hr", "blockquote",
    "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td"],
  ALLOWED_ATTR: ["href", "title", "start", "align"],
  ADD_URI_SAFE_ATTR: ["start", "align"],
  ALLOWED_URI_REGEXP: /^(?:https?|file):\/\//i,
};

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

export function blockHtml(block: Block): string {
  try {
    const inline = block.type === "text" && "tokens" in block && block.tokens;
    return DOMPurify.sanitize(inline ? marked.Parser.parseInline(block.tokens!) : marked.parser([block]), ALLOWED);
  } catch {
    return escape(block.raw);
  }
}
