// What this computer's shell knows: its commands, how a line could go on, and what was typed into it before.
// Used by the Electron main process and by the web host.
const { exec, execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { askLoginShell } = require("./loginShell.cjs");
const { inFolderOfShell } = require("./project.cjs");

const WINDOWS = process.platform === "win32";
const MOST_OFFERED = 15;
const MOST_TYPED = 3000;
const HISTORY_TAIL = 200 * 1024;
const HISTORY_FRESH_MS = 5 * 60 * 1000;

const running = new Set();

/** Runs a line in the system's plain shell, where nobody sees it. */
function runHidden(line, { cwd, timeout = 30_000 } = {}) {
  return new Promise((resolve) => {
    const child = exec(line, { cwd, timeout, windowsHide: true }, (error, stdout, stderr) => {
      running.delete(child);
      if (!error) resolve({ stdout, stderr, exitCode: 0 });
      else if (error.killed) resolve({ stdout, stderr, exitCode: 124, timedOut: true });
      else resolve({ stdout, stderr: stderr || error.message, exitCode: Number.isInteger(error.code) ? error.code : 1 });
    });
    running.add(child);
  });
}

function stopHidden() {
  for (const child of running) child.kill();
  running.clear();
}

const linesOf = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

/** Started without cmd.exe in between, which would leave it running after the time is up. */
const askPowerShell = (command) =>
  new Promise((resolve) => {
    const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 10_000 }, (_, stdout) => {
      running.delete(child);
      resolve(linesOf(stdout));
    });
    running.add(child);
  });

/** The programs in the folders of a PATH. On Windows without the endings that nobody types. */
async function programsIn(folders) {
  const endings = WINDOWS && (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").toLowerCase().split(";");
  const lists = await Promise.all([...new Set((folders ?? "").split(path.delimiter))].filter(Boolean).map((folder) => fs.readdir(folder).catch(() => [])));
  const names = lists.flat();
  return endings ? names.flatMap((name) => (endings.includes(path.extname(name).toLowerCase()) ? [name.slice(0, -path.extname(name).length)] : [])) : names;
}

/** What each shell knows besides programs. */
const OWN_WORDS = {
  zsh: "print -rl -- ${(k)functions} ${(k)aliases} ${(k)builtins} ${(k)reswords}",
  bash: "compgen -abkA function",
  fish: "functions -n; builtin -n",
};

async function scan() {
  if (WINDOWS) {
    const own = await askPowerShell("Get-Alias | ForEach-Object Name; Get-Command -Module Microsoft.PowerShell.* -CommandType Cmdlet,Function | ForEach-Object Name");
    return [...new Set([...own, ...(await programsIn(process.env.PATH))])];
  }
  const script = OWN_WORDS[path.basename(process.env.SHELL || "")] ?? ":";
  const words = linesOf((await askLoginShell(`${script}; printenv PATH`)) ?? process.env.PATH ?? "");
  const programs = await programsIn(words.pop());
  // Names with a line in front are helpers of the shell's completion.
  return [...new Set([...words.filter((word) => !word.startsWith("_")), ...programs])];
}

let known;
const looked = new Map();

/** Every command: programs, and what the shell brings or the person made. Looks again each time, the others here use the last answer. */
function commands() {
  looked.clear();
  return (known = scan());
}

async function look(command) {
  if (WINDOWS) return (await runHidden(`where ${command}`, { timeout: 6000 })).exitCode === 0;
  // The login shell also knows functions and a PATH from its startup files.
  const shell = process.env.SHELL || "/bin/bash";
  if ((await runHidden(`${shell} -lic 'command -v ${command}' </dev/null`, { timeout: 6000 })).exitCode === 0) return true;
  return (await runHidden(`which ${command}`)).exitCode === 0;
}

/** One that begins with a line would be an option of the program that looks for it. */
const NAME = /^[\w.][\w.-]*$/;

/** Whether there is a command of this name. */
async function exists(command) {
  if (!NAME.test(command)) return false;
  if ((await known)?.includes(command)) return true;
  if (!looked.has(command)) looked.set(command, look(command));
  return looked.get(command);
}

/** The same on a machine reached through SSH. Its login shell knows more than the one that runs single commands. */
async function existsOver(exec, command) {
  if (!NAME.test(command)) return false;
  const look = 'command -v "$1" >/dev/null 2>&1 || "${SHELL:-/bin/sh}" -lic "command -v $1" </dev/null >/dev/null 2>&1';
  return (await exec(`sh -c '${look}' tron ${command}`)).exitCode === 0;
}

/**
 * The word that a line ends with, the way the shell reads it, and where it starts. `quote` is one that is still open.
 * PowerShell takes the backslash for what it is in a path and has a sign of its own.
 */
function lastWord(line, windows = WINDOWS) {
  const escape = windows ? "`" : "\\";
  let word = "";
  let start = 0;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === escape && quote !== "'" && i + 1 < line.length) word += line[++i];
    else if (quote ? c === quote : c === "'" || c === '"') quote = quote ? "" : c;
    else if (quote || !/\s/.test(c)) word += c;
    else {
      word = "";
      start = i + 1;
    }
  }
  return { word, start, quote };
}

const SPECIAL = /[^\p{L}\p{N}\p{M}_@%+=:,./-]/gu;
const SPECIAL_ON_WINDOWS = /[^\p{L}\p{N}\p{M}_+=:.\\/~-]/gu;

/** The line with a name at its end that starts like the word that stood there, written so that the shell reads all of it. */
function withName(line, name, windows = WINDOWS) {
  const { start, quote } = lastWord(line, windows);
  const typed = line.slice(start);
  const folder = typed.slice(0, Math.max(typed.lastIndexOf("/"), windows ? typed.lastIndexOf("\\") : -1) + 1);
  const before = line.slice(0, start) + folder;
  // The quote may have been opened before the folder or after it.
  const opened = lastWord(before, windows).quote ? "" : quote;
  if (quote === "'") return `${before}${opened}${name.replaceAll("'", windows ? "''" : "'\\''")}'`;
  if (quote) return `${before}${opened}${name.replace(windows ? /[$`"]/g : /[$`"\\]/g, windows ? "`$&" : "\\$&")}"`;
  return before + (windows ? name.replace(SPECIAL_ON_WINDOWS, "`$&") : name.replace(SPECIAL, "\\$&"));
}

const CONTROL = /[\u0000-\u001f\u007f]/;

/** The names that start like the word, those with the same capitals first, then short before long. */
function fitting(names, word) {
  const lower = word.toLowerCase();
  const like = [...new Set(names)].filter((name) => name.length > word.length && name.toLowerCase().startsWith(lower) && !CONTROL.test(name));
  return like.sort((a, b) => b.startsWith(word) - a.startsWith(word) || a.length - b.length || (a < b ? -1 : 1)).slice(0, MOST_OFFERED);
}

/** How a line could go on: names of commands for its first word, whole lines with a file at the end for later ones. */
async function complete(line, folder) {
  const { word, start } = lastWord(line);
  const slash = Math.max(word.lastIndexOf("/"), WINDOWS ? word.lastIndexOf("\\") : -1);
  if (!line.slice(0, start).trim() && slash < 0) return fitting(await (known ?? commands()), word);
  const at = path.resolve(folder, word.slice(0, slash + 1).replace(/^~(?=[\\/])/, () => os.homedir()));
  const rest = word.slice(slash + 1);
  const names = (await fs.readdir(at).catch(() => [])).filter((name) => rest.startsWith(".") || !name.startsWith("."));
  return fitting(names, rest).map((name) => withName(line, name));
}

/** The same on a machine reached through SSH. The word is only ever data there, never run. */
async function completeOver(exec, line) {
  const { word, start } = lastWord(line, false);
  const first = !line.slice(0, start).trim();
  if (!word) return [];
  const { stdout } = await exec(inFolderOfShell(`cd "$folder" && exec bash -c "compgen ${first ? "-abck" : "-df"} -- \\"\\$1\\" 2>/dev/null | sort -u | head -n 200" bash "$1"`, word));
  const names = linesOf(stdout).filter((name) => name.startsWith(word));
  if (first) return fitting(names, word);
  const slash = word.lastIndexOf("/") + 1;
  return fitting(names.map((name) => name.slice(slash)), word.slice(slash)).map((name) => withName(line, name, false));
}

/** An older Tron put its own marker behind the agent's commands, and shells remember it. */
const ADDED = /; printf '\\n__TRON_DONE_[a-z0-9]+__%d\\n' \$\?$/;

/** zsh keeps some bytes as 0x83 and the byte with one bit turned. */
function withoutMeta(bytes) {
  const plain = Buffer.alloc(bytes.length);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) plain[length++] = bytes[i] === 0x83 && i + 1 < bytes.length ? bytes[++i] ^ 0x20 : bytes[i];
  return plain.subarray(0, length);
}

/** fish writes a line break as \n and a backslash as two. */
const fromFish = (line) => {
  const typed = /^- cmd: *(.+)/.exec(line)?.[1].replace(/\\(.)/g, (_, c) => (c === "n" ? "\n" : c)) ?? "";
  return typed.includes("\n") ? "" : typed;
};

/** Where a shell keeps its history, how to read one line of it, and what stands at the end of a line that goes on. */
function historyOf(shell, home) {
  const powershell = ["PSReadLine", "ConsoleHost_history.txt"];
  if (WINDOWS) return { file: path.join(process.env.APPDATA || path.join(home, "AppData/Roaming"), "Microsoft/Windows/PowerShell", ...powershell), goesOn: "`" };
  if (shell === "pwsh") return { file: path.join(home, ".local/share/powershell", ...powershell), goesOn: "`" };
  if (shell === "zsh") return { file: process.env.HISTFILE || path.join(home, ".zsh_history"), bytes: withoutMeta, goesOn: "\\", read: (line) => line.replace(/^: *\d+:\d+;/, "") };
  if (shell === "fish") return { file: path.join(home, ".local/share/fish/fish_history"), read: fromFish };
  return { file: process.env.HISTFILE || path.join(home, ".bash_history"), read: (line) => line.replace(/^#\d+$/, "") };
}

/** The end of a file, from the start of a line. */
async function tailOf(file) {
  const handle = await fs.open(file);
  try {
    const { size } = await handle.stat();
    const from = Math.max(0, size - HISTORY_TAIL);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(size - from), 0, size - from, from);
    return buffer.subarray(from ? buffer.indexOf(10) + 1 : 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** What a shell remembers, newest first and each line once. Entries of several lines are left out. */
async function remembered(shell, home = os.homedir()) {
  const { file, bytes = (all) => all, read = (line) => line, goesOn } = historyOf(shell, home);
  const text = await tailOf(file).then((tail) => bytes(tail).toString("utf8"), () => "");
  const lines = text.split(/\r?\n/);
  const whole = goesOn ? lines.filter((line, i) => !line.endsWith(goesOn) && !lines[i - 1]?.endsWith(goesOn)) : lines;
  const typed = whole.reverse().map((line) => read(line).trim().replace(ADDED, "")).filter(Boolean);
  return [...new Set(typed)].slice(0, MOST_TYPED);
}

let last = { at: 0, lines: [] };

/** What was typed into the person's shell before. */
async function typedBefore() {
  if (Date.now() - last.at > HISTORY_FRESH_MS) last = { at: Date.now(), lines: await remembered(path.basename(process.env.SHELL || "")) };
  return last.lines;
}

module.exports = { runHidden, stopHidden, commands, exists, existsOver, complete, completeOver, lastWord, withName, remembered, typedBefore };
