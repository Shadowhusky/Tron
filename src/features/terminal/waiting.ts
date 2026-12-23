import { classifyTerminalOutput } from "../../utils/terminalState";

/**
 * What the program in front waits for: a command, when it is a shell of its own (ssh, docker), single keys, its next
 * line (python, mysql), the answer to a question, or an answer that nobody may read.
 */
export type Wait = "shell" | "keys" | "line" | "answer" | "secret";

export interface Front {
  /** What stands before the cursor, in one line. */
  before: string;
  /** What stands behind it. */
  behind: string;
  /** It has the whole screen. */
  alternate: boolean;
  /** Claude Code, Codex and the like. */
  agent: boolean;
  /** It asked for the mouse, for its own arrow keys, or for pasted text in one piece. */
  takesKeys: boolean;
  cursorHidden: boolean;
}

/** How long nothing may come before the end of a line counts as a question, and a hidden cursor as a menu. */
export const PAUSE = 150;
export const LONG_PAUSE = 500;

const SECRET =
  /(?:pass(?:word|phrase|code)|\bpin\b|\btoken|\bsecret|\bapi[ _-]?key|密码|密碼|口令|パスワード|暗証番号|비밀번호|암호|passwort|kennwort|mot de passe|contraseña|senha|пароль)(?:.{0,160}[:：]|[?？>])?$/i;
/** Asked with the answers there are, like `[Y/n]` or `(yes/no/[fingerprint])?`, and the end of a page. */
const CHOICE = /[[(]y(?:es)?\/no?\b.{0,24}$|^--more--/i;
const PROGRESS = /\d%$|[[(]\s*(?:[\d.]+\s*\/\s*[\d.]+|[\d.]+%)\s*[\])]$|\[[=#>.\-\s█▓▒░]{4,}\]$/;
/** The prompt of psql looks like one of root. */
const DATABASE = /[=\-(*'"^!]#$/;
/** A question may show what Return alone would answer. A colon alone is how less waits. */
const QUESTION = /(?:.[:：?？]\s*(?:[[(][^\])]*[\])])?|\by\/n|press (?:any key|enter|return)\b.*)$/i;
/** `In [1]:` is where the next line goes. */
const LISTENS = /^In \[\d*\]:$/;
const LINE = /(?:[:>$#%\])›»]|^\.\.\.)$/;

/** What a program waits for after `quiet` milliseconds without a word from it. Null when nothing says that it waits. */
export function waitsFor({ before, behind, alternate, agent, takesKeys, cursorHidden }: Front, quiet: number): Wait | null {
  if (alternate || agent) return "keys";
  const line = before.trim();
  const asks = !!line && !behind.trim();
  if (asks && SECRET.test(line)) return "secret";
  if (asks && CHOICE.test(line)) return "answer";
  if (quiet >= PAUSE && line && !PROGRESS.test(line)) {
    if (!DATABASE.test(line) && classifyTerminalOutput(line) === "idle") return "shell";
    if (asks && QUESTION.test(line) && !LISTENS.test(line)) return "answer";
    if (asks && LINE.test(line)) return "line";
  }
  return takesKeys || (cursorHidden && quiet >= LONG_PAUSE) ? "keys" : null;
}

const NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex" };
const OPENERS = /^(?:sudo|doas|env|time|nohup|nice|command|exec|builtin|\w+=\S*)$/;

/** The words of a command from the program on that it starts. Null when it starts several, since nobody can tell which one is in front. */
function started(command: string, wait?: Wait | null): string[] | null {
  // PowerShell starts a program in quotes with an &.
  const line = command.trim().replace(/^& /, "");
  if (/[;\n&`]|\$\(|\|\|/.test(line.replace(/"[^"]*"|'[^']*'/g, "_"))) return null;
  const words: string[] = line.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+|["']/g) ?? [];
  const last = words.slice(words.lastIndexOf("|") + 1);
  // sudo asks for the password itself.
  const from = wait === "secret" ? 0 : last.findIndex((word) => !OPENERS.test(word));
  const [first = "", ...rest] = last.slice(Math.max(0, from));
  return [first.replace(/^["']|["']$/g, "").split(/[/\\]/).at(-1)!.replace(/\.(?:exe|cmd|bat|ps1|sh)$/i, ""), ...rest];
}

/** The program a command starts, to name it. */
export function programIn(command: string, wait?: Wait | null): string | null {
  const name = started(command, wait)?.[0] ?? "";
  return NAMES[name] ?? (/^[\w.+@-]{1,24}$/.test(name) && !name.startsWith("-") ? name : null);
}

const AGENTS = new Set("claude codex gemini opencode aider amp goose cursor-agent copilot crush droid qwen kimi".split(" "));
/** Agents, editors and monitors have a place to type of their own, and people stay in them. A pager is left within seconds, and in tmux waits a shell. */
const STAYS = new Set(
  ("vim nvim vi view emacs nano micro hx helix kak " +
    "htop top btop btm glances lazygit lazydocker gitui tig k9s ranger yazi nnn lf mc vifm weechat irssi mutt neomutt").split(" "),
);
/** Then it only answers something and ends. */
const AT_ONCE = /^(?:-p|--print|-h|--help|-v|-V|--version|exec|mcp|config|doctor|update|install|login|logout)$/;

/** Whether what runs needs no box next to it. */
export function hasOwnPlace(command: string): boolean {
  const [name, ...rest] = started(command) ?? [];
  return !!name && (STAYS.has(name) || AGENTS.has(name)) && !rest.some((word) => AT_ONCE.test(word));
}

/** The agent that a command starts, by the name of its program. */
export function agentIn(command: string): string | null {
  const name = started(command)?.[0] ?? "";
  return AGENTS.has(name) ? name : null;
}

/** Whether somebody can talk with the agent that a command starts. */
export const opensAgent = (command: string) => !!agentIn(command) && hasOwnPlace(command);
