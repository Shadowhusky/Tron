const PATH = /^(?:~|\.{1,2})?[/\\]|^[a-z]:[/\\]/i;
const WINDOWS_PATH = /^(?:[a-z]:|~|\.{1,2})?\\/i;
/** Whoever writes these knows what they do. */
const SYNTAX = /["`|&;$(){}<>*?\n]|\s#/;

/** Phones and Macs put curly quotes and long dashes in the place of typed ones. A text with straight quotes means them. */
const straight = (line: string) =>
  /["'\n]/.test(line) ? line : line.replace(/“([^“”]*)”/g, '"$1"').replace(/‘([^‘’]*)’/g, "'$1'").replace(/(^|\s)—(?=[a-z])/gi, "$1--");

/** A line as the shell has to get it. `cd` takes one folder, so everything behind it is one, spaces included. */
export function asCommand(line: string): string {
  const plain = straight(line);
  const [, cd, folder] = /^(\s*(?:cd|pushd)\s+)(\S.*?)\s*$/.exec(plain) ?? [];
  if (!folder || !PATH.test(folder) || !/[\s']/.test(folder) || SYNTAX.test(folder)) return plain;
  // A space that has a backslash is taken care of.
  if (folder.includes("\\") && !WINDOWS_PATH.test(folder)) return plain;
  if (/^'.*'$/.test(folder)) return plain;
  // In quotes ~ is only a letter.
  const home = /^~[/\\]/.exec(folder)?.[0] ?? "";
  return `${cd}${home}"${folder.slice(home.length)}"`;
}

/** `exit` as a command of its own, behind `&&` and inside of a condition too. */
const LEAVES = /(?:^|[\n;&|({]|\b(?:then|do|else)\b)\s*(?:exit|logout)\b/;

/** The same command, where `exit` ends only itself and not the shell that somebody works in. */
export function sparingShell(command: string, shell: string): string {
  const bare = command.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "_");
  if (!LEAVES.test(bare)) return command;
  // Behind a comment or the end of a text the bracket needs a line of its own. An old bash does not say of a line that
  // begins with one how it went.
  if (/^(?:zsh|bash|sh|dash|ksh)$/.test(shell)) return `${shell === "bash" ? "true && " : ""}(${command}${/[\n#]/.test(bare) ? "\n" : ""})`;
  if (shell === "fish") return `fish -c '${command.replace(/[\\']/g, "\\$&")}'`;
  if (/^(?:pwsh|powershell)$/.test(shell)) return `${shell} -NoProfile -Command '${command.replaceAll("'", "''")}'`;
  return command;
}

const START = String.raw`(?:^|[\n;&|({])\s*(?:sudo\s+)?`;
/** Programs that show their output page by page, and what turns that off, in front of them or behind. */
const PAGES: { program: RegExp; before?: string; behind?: string }[] = [
  { program: new RegExp(String.raw`${START}git(?=(?:\s+-[cC]\s+\S+)*\s+(?:log|diff|show|branch|tag|blame|annotate|reflog|stash|grep|shortlog|whatchanged|config|help|range-diff)\b)`, "g"), behind: " --no-pager" },
  { program: new RegExp(String.raw`${START}(?:systemctl|journalctl|loginctl|networkctl|coredumpctl)(?!\S)(?!.*--no-pager)`, "g"), behind: " --no-pager" },
  { program: new RegExp(String.raw`${START}aws(?=\s)(?!.*--no-cli-pager)`, "g"), behind: " --no-cli-pager" },
  { program: new RegExp(String.raw`${START}(?=(?:man|gh)\s)`, "g"), before: "PAGER=cat " },
];

/** The same command, which prints everything at once. A pager would wait for somebody who turns the pages. */
export function withoutPager(command: string, shell: string): string {
  // Texts in quotes are no commands.
  const bare = command.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (text) => "_".repeat(text.length));
  const isPosix = !/^(?:pwsh|powershell|cmd)$/.test(shell);
  const added = PAGES.flatMap(({ program, before = "", behind = "" }) => (before && !isPosix ? [] : [...bare.matchAll(program)].map((found) => ({ at: found.index + found[0].length, text: before || behind }))));
  return added.sort((a, b) => b.at - a.at).reduce((text, { at, text: more }) => text.slice(0, at) + more + text.slice(at), command);
}
