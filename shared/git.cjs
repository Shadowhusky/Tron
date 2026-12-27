const path = require("path");
const { execFile, spawn } = require("child_process");

/** Electron shows an .asar file as a folder. In somebody's project it is a file like any other. */
const fs = (() => {
  try {
    return require("original-fs");
  } catch {
    return require("fs");
  }
})();

const WINDOWS = process.platform === "win32";
const MB = 1024 * 1024;

/** Settings that start programs. A repository can bring its own, so whatever Tron runs by itself goes without them. */
const QUIET = [
  "core.fsmonitor=",
  "core.hooksPath=/dev/null",
  "core.pager=cat",
  "core.askPass=",
  "core.sshCommand=false",
  "core.untrackedCache=false",
  "credential.helper=",
  "diff.external=",
  "protocol.allow=never",
  "submodule.recurse=false",
  "gc.auto=0",
  "maintenance.auto=false",
].flatMap((setting) => ["-c", setting]);

const PASSED_ON = ["PATH", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR"];

/** Nothing of the person's own settings, no questions, no network, no locks. */
function plainEnv(home) {
  const env = {};
  for (const name of PASSED_ON) if (process.env[name]) env[name] = process.env[name];
  return {
    ...env,
    HOME: home,
    XDG_CONFIG_HOME: home,
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ATTR_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    GIT_ALLOW_PROTOCOL: "none",
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_LITERAL_PATHSPECS: "1",
    GIT_PAGER: "cat",
  };
}

/** `why`: missing, slow, big or failed. */
class GitError extends Error {
  constructor(why, detail) {
    super(detail || why);
    this.why = why;
  }
}

/** A program that was never started on this computer can take seconds until the system has looked at it. */
const answer = (file, args) =>
  new Promise((resolve) => execFile(file, args, { timeout: 15_000, windowsHide: true }, (error, out) => resolve(error ? "" : out.trim())));

async function* candidates() {
  const name = WINDOWS ? "git.exe" : "git";
  const mac = process.platform === "darwin";
  const { PATH = "", ProgramFiles, LOCALAPPDATA } = process.env;
  // On a Mac without the developer tools, /usr/bin/git opens a window that offers to install them.
  for (const dir of PATH.split(path.delimiter)) if (path.isAbsolute(dir) && !(mac && path.normalize(dir) === "/usr/bin")) yield path.join(dir, name);
  if (mac) {
    yield "/opt/homebrew/bin/git";
    yield "/usr/local/bin/git";
    const tools = await answer("/usr/bin/xcode-select", ["-p"]);
    if (tools) yield path.join(tools, "usr/bin/git");
  } else if (WINDOWS) {
    if (ProgramFiles) yield path.join(ProgramFiles, "Git", "cmd", name);
    if (LOCALAPPDATA) yield path.join(LOCALAPPDATA, "Programs", "Git", "cmd", name);
  } else yield "/usr/bin/git";
}

/** Always the whole path: Windows would otherwise start a git.exe out of the folder it is asked about. */
async function lookForGit() {
  for await (const file of candidates()) {
    const [, major, minor] = /(\d+)\.(\d+)/.exec((fs.existsSync(file) && (await answer(file, ["--version"]))) || "") ?? [];
    if (+major > 2 || (+major === 2 && +minor >= 25)) return file;
  }
  return null;
}

let looking = null;
let lookedAt = 0;
/** Whoever asks while it is looked for waits for the same answer. Where there was none it can be there a while later. */
async function findGit() {
  if (looking && ((await looking) || Date.now() - lookedAt < 30_000)) return looking;
  lookedAt = Date.now();
  return (looking = lookForGit());
}

/** Runs git and gives back what it wrote. `entries` ends a listing that gets too long. */
async function git(args, { cwd, env, input, time = 8000, limit = 48 * MB, entries = Infinity, codes = [0] }) {
  const bin = await findGit();
  if (!bin) throw new GitError("missing");
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...QUIET, ...args], { cwd, env, windowsHide: true, stdio: [input == null ? "ignore" : "pipe", "pipe", "pipe"] });
    const out = [];
    let size = 0;
    let said = "";
    let why = null;
    const stop = (reason) => {
      why ??= reason;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(stop, time, "slow");
    child.stdout.on("data", (chunk) => {
      if (why) return;
      size += chunk.length;
      if (entries !== Infinity) for (const byte of chunk) if (byte === 0) entries--;
      if (size > limit || entries < 0) stop("big");
      else out.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (said.length < 2000) said += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new GitError("missing", error.message));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (why) reject(new GitError(why));
      else if (!codes.includes(code)) reject(new GitError("failed", said.trim()));
      else resolve({ code, out: Buffer.concat(out) });
    });
    if (input == null) return;
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const parts = (out) => {
  const list = out.toString("utf8").split("\0");
  list.pop();
  return list;
};

// Letters some file systems leave out when they compare names.
const UNSEEN = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;
const isGitFolder = (name) => {
  const plain = name.replace(UNSEEN, "").toLowerCase();
  return plain === ".git" || (WINDOWS && /^(git~\d+|\.git[ .]+)$/.test(plain));
};

/** A name from git is only used when it stays inside the folder and out of `.git`. */
const isSafeName = (name) =>
  !!name &&
  !name.includes("\0") &&
  !name.includes("\ufffd") &&
  !(WINDOWS && /[\\:]/.test(name)) &&
  name.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !isGitFolder(part));

const isInside = (folder, file) => {
  const way = path.relative(folder, file);
  return way !== "" && !way.startsWith("..") && !path.isAbsolute(way);
};

const lstat = (file, options) => fs.promises.lstat(file, options).catch(() => null);
/** Only real files of a sane size: a pipe with that name would be read for ever. */
async function readText(file) {
  const stat = await fs.promises.stat(file).catch(() => null);
  return stat?.isFile() && stat.size <= 4 * MB ? fs.promises.readFile(file, "utf8").catch(() => null) : null;
}

/** Finds the repository a folder is in by looking. Git itself would read the settings in there first. */
async function locate(folder) {
  let dir = await fs.promises.realpath(folder);
  for (;;) {
    if (path.basename(dir) === ".git") return null;
    const dot = path.join(dir, ".git");
    const stat = await fs.promises.stat(dot).catch(() => null);
    let gitDir = stat?.isDirectory() ? dot : null;
    if (stat?.isFile()) {
      const to = /^gitdir: (.+?)\r?\n?$/.exec((await readText(dot)) ?? "")?.[1];
      if (to) gitDir = path.resolve(dir, to);
    }
    if (gitDir && (await lstat(path.join(gitDir, "HEAD")))) {
      const shared = (await readText(path.join(gitDir, "commondir")))?.trim();
      return { top: dir, gitDir, common: shared ? path.resolve(gitDir, shared) : gitDir };
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Reads settings from a file or from the person's own places. Reading them starts nothing. */
async function readSettings(args, env, cwd) {
  const { out } = await git(["config", "-z", ...args], { cwd, env, codes: [0, 1] });
  return new Map(
    parts(out).map((entry) => {
      const at = entry.indexOf("\n");
      return at < 0 ? [entry, "true"] : [entry.slice(0, at), entry.slice(at + 1)];
    }),
  );
}

module.exports = { QUIET, fs, git, findGit, plainEnv, parts, isSafeName, isInside, locate, readSettings, readText, lstat, GitError, WINDOWS, MB };
