import DOMPurify from "dompurify";
import { Marked, type Token } from "marked";

const marked = new Marked({
  breaks: true,
  gfm: true,
  renderer: { checkbox: ({ checked }) => (checked ? "✓ " : "○ ") },
});

export type Block = Token;

export interface AnswerBlocks {
  blocks: Block[];
  /** How many link addresses the text has defined. A new one can complete a link further up. */
  links: number;
}

export function readAnswer(text: string): AnswerBlocks {
  const tokens = marked.lexer(text);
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
