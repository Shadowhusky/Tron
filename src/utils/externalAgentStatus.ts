/**
 * What the screen of a terminal tells about an agent that runs in it, such as Claude Code, Codex, Aider or Cursor. It is
 * only asked when the agent does not say it itself, see `services/programSays.ts`. All texts are plain, as the terminal
 * shows them.
 */

/** The last `n` lines, without the empty ones at the end. */
function bottomLines(text: string, n: number): string {
  const lines = text.split(/\r?\n/);
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  return lines.slice(-n).join("\n");
}

/** Below the line that moves stand a plan, the box and a footer. */
const SPINNER_ROWS = 30;
/**
 * Claude Code: `✻ Fixing the parser… (1m 20s · ↑ 2.3k tokens)`, before 2.1 with `esc to interrupt`, which can wrap. A turn
 * that is over ends without dots: `✻ Crunched for 2s`. Codex: `• Working (12s • esc to interrupt)`.
 */
const SPINNERS = [
  /(?:^|\n)[^\S\n]*[✢✳✶✻✽·][^\S\n]+\p{Lu}[^\n]{1,80}?(?:…|\.\.\.)/u,
  /(?:^|\n)[^\n]*\besc\s+to\s+interrupt/i,
  /(?:^|\n)[^\S\n]*[•▌◦]?[^\S\n]*(?:Working|Thinking|Reviewing)[^\S\n]*(?:\([^\n]*)?(?=\n|$)/,
];
const CLOCK = /\((?:(\d+)h\s?)?(?:(\d+)m\s?)?(\d+)s\b/;

/** What moves while an agent works, and for how long it has been working, if it says so. */
export function spinnerIn(text: string): { line: string; seconds?: number } | null {
  const rows = bottomLines(text, SPINNER_ROWS);
  const found = SPINNERS.map((spinner) => spinner.exec(rows)).find(Boolean);
  if (!found) return null;
  const [first, second = ""] = rows.slice(found.index).trimStart().split("\n", 2);
  // The clock can stand in the next row. Whatever else is there has nothing to do with it.
  const line = /^\s*\(/.test(second) ? `${first}\n${second}` : first;
  const [, h, m, s] = CLOCK.exec(line) ?? [];
  return { line, ...(s && { seconds: Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s) }) };
}

/**
 * A question stands at the bottom of the screen. Once it has its answer, it moves up with everything else, so looking
 * further up would find it again. The one of Claude Code takes 13 rows, more in a narrow terminal.
 */
const QUESTION_ROWS = 20;
/** Other programs ask in fewer, and print more text that only looks like a question. */
const SHORT_QUESTION_ROWS = 6;
const ANSWERS = String.raw`(?:\bYes\b[\s\S]{0,300}\bNo\b|[([]y(?:es)?\/no?[)\]])`;
const QUESTIONS = [
  new RegExp(String.raw`(?:do you want|would you like) to (?:proceed|continue|make|run)[\s\S]{0,900}(?:Esc to cancel|[❯►›>]\s*\d+\.\s*Yes|${ANSWERS})`, "i"),
  new RegExp(String.raw`are you sure\??[\s\S]{0,300}${ANSWERS}`, "i"),
  new RegExp(String.raw`\b(?:allow|approve)\s+(?:this\s+)?(?:command|execution|tool|edits?|changes?|patch)\b[\s\S]{0,300}${ANSWERS}`, "i"),
  /\b(?:allow|approve)\s+(?:Bash|Read|Edit|MultiEdit|Write|Glob|Grep|Fetch|Search|WebFetch|WebSearch|Agent|Explore|Task|Skill|NotebookEdit|PowerShell|mcp__)\b/i,
  /\b(?:waiting for|needs?)\s+(?:user\s+)?(?:approval|permission)\b/i,
  /allow this action\??/i,
  /[❯►›]\s*\d+\.\s+(?:Yes|No|Allow|Approve|Cancel|Skip|Continue|Abort)\b/i,
];
/** Too common to mean anything where no agent runs. */
const SHORT_QUESTION = /[([]y(?:es)?\/no?[)\]]\s*\??/i;

/** Whether somebody has to say yes to something there. */
export function asksForYes(text: string, agent: boolean): boolean {
  const rows = bottomLines(text, agent ? QUESTION_ROWS : SHORT_QUESTION_ROWS);
  return QUESTIONS.some((question) => question.test(rows)) || (agent && SHORT_QUESTION.test(rows));
}

const BRANDS = {
  claude: [
    /Welcome\s+to\s+Claude\s+Code|✻\s*Welcome\s+to\s+Claude|✻\s*Claude\s+Code\b|\bClaude\s+Code\s+v\d/i,
    // Outside of its welcome: between turns, in its footer, on its own pages.
    /\bcwd:\s+\/[\w/.-]+|\b(?:claude-)?(?:sonnet|opus|haiku|fable)\s?-?\d|\bClaude\s+Code\b.*\bv\d|\bClaude\s+Max\b|shift\+tab to cycle|bypass\s?permissions\s?on/i,
  ],
  codex: [/\bOpenAI\s+Codex(?:\s+(?:CLI|v?\d[\w.-]*))?\b|\bCodex\s+(?:CLI|v?\d[\w.-]*|agent|chat|repl)\b|chatgpt\.com\/codex|openai\/codex|\bcodex resume\b/i],
  aider: [/\baider\b\s*v?\d|^Aider\s/im],
  cursor: [/\bcursor\s+(?:cli|agent)\b/i],
};
export type ExternalAgentBrand = keyof typeof BRANDS;

/** Which agent a text is from. Claude Code comes first: it may write about the others, and they do not write like it. */
export function detectAgentBrand(text: string): ExternalAgentBrand | null {
  const found = Object.entries(BRANDS).find(([, marks]) => marks.some((mark) => mark.test(text)));
  return (found?.[0] as ExternalAgentBrand) ?? null;
}

/** Up to 2.0 a box with `│ >`, since then a `❯` between two lines, with one of these hints below it. */
const CLAUDE_BOX = /╭─{3,}.*\n[\s\S]{0,300}?[│|][\s\S]{0,80}?[>›]\s*_?/;
const CLAUDE_FOOTER = /shift\+tab to cycle|\?\s*for shortcuts|bypass\s?permissions|plan mode|accept edits/i;
const CODEX_BOX = /(?:^|\n)\s*›\s/;

/**
 * Whether the end of a history shows what the agent keeps on the screen while it runs. Its welcome stays in the
 * scrollback after it has ended, and this does not.
 */
export function hasLiveAgentFrame(tail: string, brand: ExternalAgentBrand): boolean {
  if (brand === "claude") return !!spinnerIn(tail) || CLAUDE_BOX.test(tail) || CLAUDE_FOOTER.test(tail);
  return brand === "codex" && (!!spinnerIn(tail) || CODEX_BOX.test(tail));
}
