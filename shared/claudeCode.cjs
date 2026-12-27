// Claude Code notes on the disk which conversation each of its processes has. With that it can go on after a restart.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loginVariables } = require("./loginShell.cjs");
const { asWord } = require("./shellIntegration.cjs");

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const list = (words) => words.split(" ");
/** The options that hold for a whole conversation, by the words that belong to each. Which conversation it was, a first request and what only `--print` takes are not among them. */
const ALONE = list("--dangerously-skip-permissions --allow-dangerously-skip-permissions --chrome --no-chrome --ide --verbose --bare --brief --restricted --safe-mode --strict-mcp-config --disable-slash-commands --ax-screen-reader --exclude-dynamic-system-prompt-sections");
const WITH_ONE = list("--model --fallback-model --effort --agent --permission-mode --setting-sources --system-prompt-snapshot --autocompact --remote-control-session-name-prefix");
const WITH_TEXT = list("--agents --settings --plugin-dir --plugin-url --system-prompt --system-prompt-file --append-system-prompt --append-system-prompt-file --debug-file");
const PERHAPS_ONE = list("--debug -d --remote-control --prompt-suggestions --worktree -w");
const WITH_ALL = list("--add-dir --allowedTools --allowed-tools --disallowedTools --disallowed-tools --tools --mcp-config --betas");

const FOLLOWS = new Map([
  ...ALONE.map((name) => [name, () => 0]),
  ...[...WITH_ONE, ...WITH_TEXT].map((name) => [name, () => 1]),
  ...PERHAPS_ONE.map((name) => [name, (values) => Math.min(values, 1)]),
  ...WITH_ALL.map((name) => [name, (values) => values]),
]);
/** The system tells the words of a running program with spaces between them. Where a value can have spaces too, nobody knows where it ends. */
const CLEAR = new Set([...ALONE, ...WITH_ONE, ...PERHAPS_ONE]);

const WORDS = /(?:[^\s"'\\`|&;()<>]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+|\S/g;
/** PowerShell takes the backslash for what it is in a path. */
const WORDS_THERE = /(?:[^\s"'`|&;()<>]|`.|"(?:[^"`]|`.)*"|'[^']*')+|\S/g;
const SIGN = /^[|&;()<>`"'\\]$/;
const bare = (word) => word.replace(/["']/g, "");

/** The words of one plain command as they were typed, or null for more than that. */
function wordsOf(line, powershell) {
  if (/[\r\n]/.test(line)) return null;
  const words = line.match(powershell ? WORDS_THERE : WORDS) ?? [];
  if (powershell && words[0] === "&") words.shift();
  if (!words.length || words.some((word) => SIGN.test(word))) return null;
  return powershell && /^["']/.test(words[0]) ? [`& ${words[0]}`, ...words.slice(1)] : words;
}

const isClaude = (word) => /^(?:claude(?:\.(?:exe|cmd|bat|ps1|[cm]?js))?|claude-code(?:@[\w.-]+)?)$/i.test(bare(word).split(/[\\/]/).pop());

/** What of these words holds for the conversation, and whether it has a copy of the project without a name. */
function lasting(words) {
  const kept = [];
  let unnamed = false;
  for (let i = 0; i < words.length && words[i] !== "--"; i++) {
    const [name, value] = bare(words[i]).split(/=([^]*)/);
    const follows = FOLLOWS.get(name);
    if (!follows) continue;
    const next = words.slice(i + 1);
    const option = next.findIndex((word) => bare(word).startsWith("-"));
    const count = value === undefined ? follows(option < 0 ? next.length : option) : 0;
    if (/^(?:--worktree|-w)$/.test(name) && value === undefined && !count) unnamed = true;
    else kept.push(...words.slice(i, i + 1 + count));
    i += count;
  }
  return { kept, unnamed };
}

/** From what somebody has typed. An alias passes on what follows it. */
function fromTyped(words, at) {
  const { kept, unnamed } = lasting(words.slice(at + 1));
  return { words: [...words.slice(0, at + 1), ...kept], unnamed };
}

/** From what the system tells of the program, or null when that is not clear. */
function fromSystem(started, kind) {
  const words = started.split(" ");
  const at = words.slice(0, 3).findIndex(isClaude);
  if (at < 0 || !words.slice(0, at + 1).every((word) => !path.isAbsolute(word) || fs.existsSync(word))) return null;
  const options = words.slice(at + 1);
  if (options.some((word) => FOLLOWS.has(word.split("=")[0]) && !CLEAR.has(word.split("=")[0]))) return null;
  const { kept, unnamed } = lasting(options);
  const all = [...words.slice(0, at + 1), ...kept].map((word) => asWord(word, kind));
  return all.includes(null) ? null : { words: all, unnamed };
}

/**
 * The line that goes on with a conversation, for a shell of this `kind`. It is what somebody has `typed`, with its options
 * and without its request. Where that was an alias or more than one command, it is what the program was `started` with,
 * and `isPlain` is not true: the shell may have gone somewhere else first. Leave `started` out for a program that runs
 * inside another one, like a sandbox. Its own words do not mention that.
 */
function lineFor({ typed = "", started, id, cwd, isKept }, kind) {
  const words = wordsOf(typed, kind.startsWith("p"));
  const at = words?.findIndex(isClaude) ?? -1;
  const alias = words?.findIndex((word) => !/^\w+=/.test(word)) ?? -1;
  const found = at >= 0 ? fromTyped(words, at)
    : (started && fromSystem(started, kind)) || (alias >= 0 && !/^(?:fg|%.*)$/.test(words[alias]) ? fromTyped(words, alias) : null);
  if (!found) return null;
  const copy = found.unnamed && /[\\/]\.claude[\\/]worktrees[\\/]([\w.-]+)/.exec(cwd ?? "")?.[1];
  return { line: [...found.words, ...(copy ? ["--worktree", copy] : []), ...(isKept ? ["--resume", id] : [])].join(" "), isPlain: at >= 0 };
}

const read = async (file) => {
  try {
    return JSON.parse(await fs.promises.readFile(file, "utf8"));
  } catch {
    return null;
  }
};
const namesIn = (folder) => fs.promises.readdir(folder).catch(() => []);
const exists = (file) => fs.promises.access(file).then(() => true, () => false);
const home = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");

/** Where a conversation is kept. Before its first request that is nowhere, and there is nothing to go on with. */
async function fileOf(folder, { sessionId, cwd = "" }) {
  const at = async (project) => {
    const file = path.join(folder, "projects", project, `${sessionId}.jsonl`);
    return (await exists(file)) ? file : null;
  };
  return (await at(cwd.replace(/[^a-zA-Z0-9]/g, "-"))) ?? (await Promise.all((await namesIn(path.join(folder, "projects"))).map(at))).find(Boolean) ?? null;
}

async function firstIn(folder, programs) {
  for (const { pid, ...program } of programs) {
    const note = await read(path.join(folder, "sessions", `${pid}.json`));
    if (!ID.test(note?.sessionId) || (note.kind ?? "interactive") !== "interactive") continue;
    const file = await fileOf(folder, note);
    return { pid, ...program, id: note.sessionId, cwd: note.cwd, isKept: !!file, file, home: folder };
  }
  return null;
}

/** Somebody may have given it another folder in the files of their shell. Reading those takes a while. */
let moved;

/** The conversation of the first of these programs that has one, or null. */
async function conversationAmong(programs, isHurried = false) {
  const found = await firstIn(home(), programs);
  if (found || !programs.some(({ started }) => /claude/i.test(started ?? ""))) return found;
  if (!isHurried) moved ??= (await loginVariables()).CLAUDE_CONFIG_DIR ?? "";
  return moved ? firstIn(moved, programs) : null;
}

/** The conversation that a line goes on with, see `lineFor`, or null. */
async function conversationIn(line, cwd) {
  const id = / --resume (\S+)$/.exec(line)?.[1];
  if (!ID.test(id)) return null;
  for (const folder of [home(), moved]) {
    const file = folder && (await fileOf(folder, { sessionId: id, cwd }));
    if (file) return { id, cwd, file, home: folder };
  }
  return null;
}

module.exports = { conversationAmong, conversationIn, lineFor };
