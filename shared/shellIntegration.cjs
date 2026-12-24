// Tron follows a shell through markers it prints around every command (src/services/blocks.ts).
// zsh, bash, fish and PowerShell print them from a script of ours that first loads what
// the shell loads anyway. cmd.exe and other shells start as they are.
const fs = require("node:fs");
const path = require("node:path");
const { execSync } = require("node:child_process");
const files = require("./files.cjs");
const scripts = require("./shellScripts.cjs");

/** zsh, bash, fish, pwsh or powershell, from the shell's path; "" for any other. */
function shellKind(shell) {
  const name = shell.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, "");
  return ["zsh", "bash", "fish", "pwsh", "powershell"].includes(name) ? name : "";
}

const isPowerShell = (shell) => shellKind(shell).startsWith("p");

/** Text that is one word for a shell of this kind, whatever is in it. Null where nobody knows how that is written. */
function asWord(text, kind) {
  if (/^[\w./-][\w./:%+-]*$/.test(text)) return text;
  // The one that comes with Windows loses these on the way to a program.
  if (kind === "powershell" && (!text || text.includes('"') || /\s.*\\$/s.test(text))) return null;
  if (kind.startsWith("p")) return `'${text.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
  if (kind === "fish") return `'${text.replace(/[\\']/g, "\\$&")}'`;
  return kind ? `'${text.replaceAll("'", "'\\''")}'` : null;
}

/** As in every terminal on a Mac. An app from the Dock knows nothing that only the files of a login set, like the PATH of Homebrew. */
const asLogin = (shell) => (/^(?:zsh|bash|fish|pwsh|sh|ksh)$/.test(path.basename(shell)) ? ["-l"] : []);

function pickShell(platform, preferred, exists) {
  if (platform === "win32") {
    const shell = ["pwsh.exe", "powershell.exe"].find(exists) || "cmd.exe";
    return { shell, args: shell === "cmd.exe" ? [] : ["-NoLogo"] };
  }
  const candidates = [preferred, "/bin/zsh", "/usr/bin/zsh", "/bin/bash", "/usr/bin/bash", "/bin/sh"];
  const shell = candidates.find((candidate) => candidate && exists(candidate)) || "/bin/sh";
  return { shell, args: platform === "darwin" ? asLogin(shell) : [] };
}

function onPath(program) {
  try {
    execSync(`where ${program}`, { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

const detected = new Map();

/** The shell for new sessions. Looked for once: on Windows each look starts a process. */
function detectShell() {
  const preferred = process.env.SHELL;
  if (!detected.has(preferred)) detected.set(preferred, pickShell(process.platform, preferred, process.platform === "win32" ? onPath : fs.existsSync));
  const { shell, args } = detected.get(preferred);
  return { shell, args: [...args] };
}

function upToDate(file, text) {
  try {
    if (process.platform !== "win32" && (fs.statSync(file).mode & 0o777) !== 0o600) return false;
    return fs.readFileSync(file, "utf8") === text;
  } catch {
    return false;
  }
}

const written = new Set();

/** Writes the scripts of a kind of shell into `folder` when they differ from Tron's. */
function writeScripts(folder, kind) {
  if (written.has(`${folder}\n${kind}`)) return;
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") fs.chmodSync(folder, 0o700);
  for (const [name, text] of Object.entries(scripts[kind])) {
    const file = path.join(folder, name);
    if (!upToDate(file, text)) files.writeFile(file, text);
  }
  written.add(`${folder}\n${kind}`);
}

/** True when `dir` holds a Tron-generated shim (nested-Tron detection). */
function isTronShellInitDir(dir) {
  try {
    const f = path.join(dir, ".zshenv");
    return fs.existsSync(f) && fs.readFileSync(f, "utf-8").includes("Tron shell integration");
  } catch {
    return false;
  }
}

function zsh(args, env, folder) {
  const out = { ...env };
  // Resolve the ORIGINAL user ZDOTDIR to chain to. An inherited ZDOTDIR that
  // is a Tron shim dir (nested Tron sessions — including this very dir when
  // relaunched from one of our own terminals) must not be chained to
  // directly: the shim would source itself recursively. In that case fall
  // back to whatever original the outer session preserved.
  const userZdot =
    env.ZDOTDIR && env.ZDOTDIR !== folder && !isTronShellInitDir(env.ZDOTDIR)
      ? env.ZDOTDIR
      : env.TRON_USER_ZDOTDIR || "";
  if (userZdot) out.TRON_USER_ZDOTDIR = userZdot;
  else delete out.TRON_USER_ZDOTDIR;
  out.ZDOTDIR = folder;
  return { args, env: out };
}

// bash ignores --rcfile in a login shell, so ours plays the login part itself.
function bash(args, env, folder) {
  if (!args.every((arg) => arg === "--login" || /^-[il]+$/.test(arg))) return null;
  const out = { ...env };
  if (args.some((arg) => arg === "--login" || /^-[il]*l/.test(arg))) out.TRON_BASH_LOGIN = "1";
  else delete out.TRON_BASH_LOGIN;
  return { args: ["--rcfile", path.join(folder, "tron.bash")], env: out };
}

function fish(args, env, folder) {
  const file = path.join(folder, "tron.fish").replace(/[\\']/g, "\\$&");
  return { args: [...args, "--init-command", `source '${file}'`], env };
}

// Read and run as a block of text, so the execution policy, which stops script files,
// does not stop it. -Command comes last: PowerShell takes the rest as the command.
function powershell(args, env, folder) {
  if (args.some((arg) => /^-(c|command|f|file|e|ec|encodedcommand|noninteractive)$/i.test(arg))) return null;
  const file = path.join(folder, "tron.ps1").replace(/'/g, "''");
  const command = `try { . ([scriptblock]::Create([IO.File]::ReadAllText('${file}'))) } catch {}`;
  return { args: [...args, "-NoExit", "-Command", command], env };
}

const START = { zsh, bash, fish, pwsh: powershell, powershell };

/**
 * The arguments and environment that make `shell` print Tron's markers, for spawning it
 * in a terminal, which `tells` then says. The scripts go into `folder`, readable only by
 * their owner. Unchanged for other shells, and when TRON_SHELL_INTEGRATION is 0.
 */
function integrate(shell, args, env, folder) {
  const kind = shellKind(shell);
  if (!kind || env.TRON_SHELL_INTEGRATION === "0") return { args, env };
  // On Windows only PowerShell; Windows PowerShell nowhere else.
  if (process.platform === "win32" ? !kind.startsWith("p") : kind === "powershell") return { args, env };
  const started = START[kind](args, env, folder);
  if (!started) return { args, env };
  try {
    writeScripts(folder, kind === "pwsh" ? "powershell" : kind);
  } catch (error) {
    console.warn("[Tron] shell-integration setup failed:", error);
    return { args, env };
  }
  return { args: started.args, env: { ...started.env, TRON_SHELL_INTEGRATION: "1" }, tells: true };
}

/** Stands for the folder of the scripts, which only the other computer knows. */
const THERE = "@TRON@";

/**
 * The same for another computer, whose shell nobody knows yet: for each kind what has to be written there, and the
 * arguments and environment for it. See keeper.py.
 */
const forAnyShell = () =>
  Object.fromEntries(["zsh", "bash", "fish"].map((kind) => {
    const { args, env } = START[kind](["-l"], kind === "zsh" ? { PROMPT_EOL_MARK: "" } : {}, THERE);
    return [kind, { files: scripts[kind], args, env: { ...env, TRON_SHELL_INTEGRATION: "1" } }];
  }));

module.exports = { asWord, detectShell, forAnyShell, integrate, isPowerShell, pickShell, shellKind };
