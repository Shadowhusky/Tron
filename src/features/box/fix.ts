import type { Block } from "../../services/blocks";
import { isDefinitelyNaturalLanguage, isKnownExecutable, isLikelyImperative, isScannedCommand, programNames } from "../../utils/commandClassifier";
import { isFailure } from "../../utils/commandMarks";
import { stripAnsi } from "../../utils/contextCleaner";
import { extractFilename, isWindowsPath } from "../../utils/platform";
import { firstWord } from "./readAs";

interface Word {
  /** Without quotes and backslashes. */
  text: string;
  at: number;
  end: number;
  /** It names the program that runs. */
  program: boolean;
}

/** What helps to put a command right without asking a model. */
export interface Surroundings {
  /** Lines typed before. */
  earlier: string[];
  /** The scanned programs are the ones of this session. */
  here: boolean;
  home: () => Promise<string | undefined>;
  exists: (program: string) => Promise<boolean>;
  list: (folder: string) => Promise<{ name: string; isDirectory: boolean }[] | null>;
}

const PARTS = /(?:[^\s"'\\|&;()<>]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+|[|&;()<>]+/g;
const QUOTED = /\\(.)|"((?:[^"\\]|\\.)*)"|'([^']*)'/g;
/** PowerShell takes the backslash for what it is in a path. */
const PARTS_THERE = /(?:[^\s"'`|&;()<>]|`.|"(?:[^"`]|`.)*"|'[^']*')+|[|&;()<>]+/g;
const QUOTED_THERE = /`(.)|"((?:[^"`]|`.)*)"|'([^']*)'/g;
/** A program follows these. */
const LEADS_IN = new Set(["sudo", "doas", "env", "time", "nohup", "command", "builtin", "exec", "nice", "xargs", "noglob", "nocorrect", "then", "do", "else", "!"]);

function splitWords(command: string, powershell = false): Word[] {
  const words: Word[] = [];
  let program = true;
  for (const part of command.matchAll(powershell ? PARTS_THERE : PARTS)) {
    const raw = part[0];
    if (/^[|&;()<>]/.test(raw)) {
      program = !/[<>]/.test(raw);
      continue;
    }
    const text = raw.replace(powershell ? QUOTED_THERE : QUOTED, (_, escaped, double, single) => escaped ?? double?.replace(powershell ? /`(.)/g : /\\(["\\$`])/g, "$1") ?? single ?? "");
    const aside = program && (LEADS_IN.has(text) || /^[A-Za-z_]\w*=|^-/.test(text));
    words.push({ text, at: part.index, end: part.index + raw.length, program: program && !aside });
    if (!aside) program = false;
  }
  return words;
}

/** Ended or put aside on purpose: Ctrl+C, Ctrl+\, a closed pipe, kill, Ctrl+Z. */
const onPurpose = (code: number) => [130, 131, 141, 143].includes(code) || (code >= 145 && code <= 150);
/** Their 1 is an answer, like "nothing found" or "they differ". */
const ANSWERS = new Set(["grep", "egrep", "fgrep", "zgrep", "rg", "ag", "ack", "diff", "colordiff", "cmp", "which", "whence", "type", "expr"]);
/** They end with the code of the last command that ran inside. */
const SHELLS = new Set(["bash", "zsh", "sh", "fish", "ssh", "su", "tmux", "screen", "exit", "logout"]);

const LONGEST_NAME = 32;

/** For the agent, when no single command helps. */
export function whyRequest(command: string): string {
  const name = command.trim().split("\n")[0];
  return `Find out why ${name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME).trim()}…` : name} failed, and fix it`;
}

/** Whether a command failed in a way somebody would want to put right. */
export function needsFixing({ command, exitCode, output, cwd }: Block): boolean {
  if (!isFailure(exitCode) || onPurpose(exitCode)) return false;
  const words = splitWords(command, isWindowsPath(cwd));
  const last = words.map((w) => w.program).lastIndexOf(true);
  const program = extractFilename(words[last]?.text ?? "").replace(/\.exe$/i, "");
  const next = words[last + 1]?.text;
  if (SHELLS.has(program) && (program === "ssh" ? exitCode !== 255 : !next || next.startsWith("-"))) return false;
  if (exitCode === 1 && (ANSWERS.has(program) || (program === "git" && (next === "diff" || next === "grep")))) return false;
  const said = stripAnsi(output.slice(-2000)).trim();
  return !said.includes("^C") && (exitCode !== 1 || !!said);
}

/** How many letters are missing, too many, wrong or swapped. */
function slips(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    [before, last] = [last, row];
  }
  return last[b.length];
}

const letters = (word: string) => [...word].sort().join("");

/** The one name a word was meant to be. Null when none is near, or two are as near. */
export function nearest(word: string, names: Iterable<string>, unlikely: (name: string, wrong: number) => number = () => 0): string | null {
  const typed = word.toLowerCase();
  const most = typed.length < 5 ? 1 : 2;
  let best: string | null = null;
  let least = Infinity;
  for (const name of new Set(names)) {
    if (name === word || Math.abs(name.length - word.length) > most) continue;
    const meant = name.toLowerCase();
    const wrong = slips(typed, meant);
    const swapped = wrong > 0 && letters(typed) === letters(meant);
    // With two letters everything is near everything.
    if (wrong > most || (typed.length < 3 && wrong && !swapped)) continue;
    const cost = wrong * 2 - (swapped ? 1 : 0) + (swapped || typed[0] === meant[0] ? 0 : 1) + unlikely(name, wrong);
    if (cost < least) [best, least] = [name, cost];
    else if (cost === least) best = null;
  }
  return best;
}

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The shell looked for this word and found no program. PowerShell says so in the language of Windows. */
const isMissing = (said: string, word: string) => {
  const name = literally(word);
  return new RegExp(
    [
      `(?:not found|no such file or directory): ${name}\\s*$`, `(?:^|[\\s:])${name}: (?:command )?not found`, `Command '${name}' not found`,
      `The term '${name}' is\\s+not`, `“${name}”项识别为`, `ObjectNotFound: \\(${name}:String\\) \\[\\], Comm`,
    ].join("|"),
    "m",
  ).test(said);
};
const NO_FOLDER = /(?:^|:)cd(?::\d+)?: |^(?:cd|chdir|sl) : |^Set-Location: /m;

/** "cd.." and "ls-la" only lack a space. */
function spaced(word: string): string | null {
  const [, program, rest] = /^([a-z]+)([.~/].*|-[a-zA-Z]{1,4}|--.+)$/.exec(word) ?? [];
  return program && isKnownExecutable(program) && !isKnownExecutable(word) ? `${program} ${rest}` : null;
}

async function programFor(word: string, { earlier, here, exists }: Surroundings): Promise<string | null> {
  const used = new Set(earlier.map(firstWord));
  const names = programNames(here).filter((name) => !["sudo", "doas", "su"].includes(name));
  const unlikely = (name: string, wrong: number) =>
    isKnownExecutable(name) ? (used.has(name) ? 0 : 1) : wrong > 1 || word.length < 4 ? Infinity : used.has(name) ? 1 : 2;
  // A name most people know is not misspelt, the program is missing.
  const meant = isKnownExecutable(word) ? word : nearest(word, names, unlikely);
  if (!meant) return null;
  const numbered = names.find((name) => name.startsWith(meant) && /^\d$/.test(name.slice(meant.length)));
  for (const name of [meant, numbered]) {
    if (!name || name === word) continue;
    if ((here && isKnownExecutable(name) && (used.has(name) || isScannedCommand(name))) || (await exists(name))) return name;
  }
  return null;
}

/** Follows a path from folder to folder and puts misspelt names right. Null when none was misspelt, or nothing is near. */
async function pathFor(typed: string, from: string, filesToo: boolean, { home, list }: Surroundings): Promise<string | null> {
  if (/^[-+]|[$*`{]/.test(typed)) return null;
  const windows = isWindowsPath(from);
  const parts = typed.split(windows ? /[\\/]/ : "/");
  let folder = typed.startsWith("/") ? "" : from.replace(windows ? /[\\/]$/ : /\/$/, "");
  let changed = false;
  for (const [i, part] of parts.entries()) {
    if (!part) continue;
    if (windows && i === 0 && part.endsWith(":")) {
      folder = part;
      continue;
    }
    if (i === 0 && part === "~") {
      const own = await home();
      if (!own) return null;
      folder = own;
      continue;
    }
    if (part !== "." && part !== "..") {
      // "C:" alone is the folder that drive was in last.
      const items = await list(/^$|:$/.test(folder) ? `${folder}/` : folder);
      if (!items) return null;
      if (!items.some(({ name }) => name === part)) {
        const fitting = items.filter((item) => item.isDirectory || (filesToo && i === parts.length - 1));
        const name = nearest(part, fitting.map((item) => item.name));
        if (!name) return null;
        parts[i] = name;
        changed = true;
      }
    }
    folder += `/${parts[i]}`;
  }
  return changed ? parts.join(typed.includes("\\") ? "\\" : "/") : null;
}

/** In quotes when it was typed in quotes, otherwise with the shell's own sign before what it would read. */
function asTyped(path: string, raw: string, powershell: boolean): string {
  const quote = raw[0];
  if (/["']/.test(quote) && !path.includes(quote) && !path.startsWith("~")) return quote + path + quote;
  if (powershell) return path.replace(/[\s"'`$&|;,()<>[\]{}@#]/g, "`$&");
  return path.replace(/[\s"'\\$`&|;()<>*?[\]{}!#]/g, "\\$&");
}

const HINT = /did you mean|similar|you meant/i;
const UNKNOWN = /unknown|unrecogni[sz]ed|not recogni[sz]ed|unexpected|invalid|no such|not (?:a|found)\b|missing script|no rule|no command|did not match|does not (?:appear|exist)|could not resolve/i;
const NO_FILE = /no such file|cannot (?:access|open|find)|did not match any file|does not exist/i;
/** A guess at what they should work on would be a dangerous one. */
const DESTROYS = new Set(["rm", "rmdir", "mv", "unlink", "shred", "dd", "truncate"]);

const mentions = (line: string, word: string) => new RegExp(`(?<![\\p{L}\\p{N}_.-])${literally(word)}(?![\\p{L}\\p{N}_-])`, "u").test(line);

/** What was typed before in the place of the last of these words. */
const typedThere = (start: string[], earlier: string[]) =>
  earlier.flatMap((line) => {
    if (firstWord(line) !== start[0]) return [];
    const words = splitWords(line).map((w) => w.text);
    return words.length > start.length && start.every((text, i) => words[i] === text) ? [words[start.length]] : [];
  });

/** An argument its program does not know. The program often says which one was meant, or there is a file with that name, or it was typed right before. */
async function argumentFor(words: Word[], said: string, cwd: string, around: Surroundings): Promise<{ word: Word; text: string } | null> {
  const lines = said.split("\n").filter((line) => line.trim());
  const hint = HINT.exec(said);
  // Git and others put what they suggest on lines of its own, in any language.
  const tokens = (hint ? said.slice(hint.index) : lines.slice(1).filter((line) => /^\s+\S+$/.test(line)).join("\n"))
    .split(/[\s"'`“”‘’«»„()[\]{},;|<>]+/)
    .map((token) => token.replace(/[.?!:]+$/, ""));
  for (const [i, word] of words.entries()) {
    const first = words.slice(0, i).map((w) => w.program).lastIndexOf(true);
    const name = word.text.replace(/^-+/, "");
    if (word.program || first < 0 || name.length < 2 || tokens.includes(word.text)) continue;
    const program = words[first].text;
    // Who does not know a word says so at once. Further down the same word can be about anything.
    const denial = lines.slice(0, 2).find((line) => mentions(line, name) && (UNKNOWN.test(line) || HINT.test(line) || line.startsWith(program)));
    if (!denial) continue;
    const options = word.text.startsWith("--") ? said.match(/--[a-z][\w-]+/g) : null;
    const named = nearest(word.text, options ?? tokens);
    if (named) return { word, text: named };
    if (DESTROYS.has(program)) continue;
    const text = (NO_FILE.test(denial) ? await pathFor(word.text, cwd, true, around) : null)
      ?? nearest(word.text, typedThere(words.slice(first, i).map((w) => w.text), around.earlier));
    if (text) return { word, text };
  }
  return null;
}

/** The command somebody meant, when it was only misspelt. */
export async function findFix({ command, output, exitCode, cwd }: Block, around: Surroundings): Promise<string | null> {
  if (command.trim().includes("\n")) return null;
  const powershell = isWindowsPath(cwd);
  const words = splitWords(command, powershell);
  const put = (word: Word, text: string) => (command.slice(0, word.at) + text + command.slice(word.end)).trim();
  const putPath = (word: Word, path: string | null) => path && put(word, asTyped(path, command.slice(word.at), powershell));

  const end = stripAnsi(output.slice(-2000));
  const missing = words.find((word) => word.program && isMissing(end, word.text));
  if (missing) {
    const plain = words.filter((word) => !/\s/.test(word.text)).map((word) => word.text).join(" ");
    if (isDefinitelyNaturalLanguage(plain) || isLikelyImperative(plain)) return null;
    const apart = spaced(missing.text);
    if ((powershell ? /[\\/]/ : /\//).test(missing.text) && !apart) return putPath(missing, await pathFor(missing.text, cwd, true, around));
    const program = (await programFor(missing.text, around)) ?? apart;
    return program && put(missing, program);
  }
  if (exitCode === 127) return null;

  if (NO_FOLDER.test(end)) {
    const folder = words[words.findIndex((word) => word.program && /^(?:cd|chdir|sl|Set-Location)$/i.test(word.text)) + 1];
    return folder && !folder.program ? putPath(folder, await pathFor(folder.text, cwd, false, around)) : null;
  }

  const wrong = await argumentFor(words, stripAnsi(output.slice(0, 4000)), cwd, around);
  return wrong && putPath(wrong.word, wrong.text);
}
