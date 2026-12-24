// Where a shell is, what lies there, and what people wrote down there for coding agents.
// Used by the Electron main process and by the web host.
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const NAMES = ["AGENTS.md", "CLAUDE.md"];
/** Bytes read of one file. */
const LIMIT = 32 * 1024;

/** Folders full of names that say nothing about a project, and how much of the rest a model gets to see. */
const NOT_LISTED = ["node_modules", ".git", "dist", "build", ".next", "__pycache__", "venv", ".venv", ".DS_Store"];
const DEEPEST = 3;
const MOST_FILES = 100;

const within = (folder, file) => file.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

async function findRoot(folder) {
  for (let at = folder; ; at = path.dirname(at)) {
    if (await fs.stat(path.join(at, ".git")).then(() => true, () => false)) return at;
    if (path.dirname(at) === at) return folder;
  }
}

/**
 * The start of the instructions in one folder. What is read here goes to a model without a question,
 * so in a project a link may not lead out of it: somebody else may have put it there.
 */
async function readIn(folder, root) {
  for (const name of NAMES) {
    let file;
    try {
      const real = await fs.realpath(path.join(folder, name));
      if ((root && !within(root, real)) || !(await fs.stat(real)).isFile()) continue;
      file = await fs.open(real);
      const { buffer, bytesRead } = await file.read(Buffer.alloc(LIMIT), 0, LIMIT, 0);
      const text = new TextDecoder().decode(buffer.subarray(0, bytesRead), { stream: true });
      if (text.trim() && !text.includes("\0")) return { path: path.join(folder, name), text, cut: bytesRead === LIMIT };
    } catch {
      continue;
    } finally {
      await file?.close();
    }
  }
}

/** The folders of a project from its root down to this one. The project is the repository, or only the folder where there is none. */
async function foldersOf(cwd) {
  const folder = cwd && path.isAbsolute(cwd) ? await fs.realpath(cwd).catch(() => "") : "";
  if (!folder) return [];
  const root = await findRoot(folder);
  const parts = path.relative(root, folder).split(path.sep).filter(Boolean);
  return [root, ...parts.map((_, i) => path.join(root, ...parts.slice(0, i + 1)))];
}

/** The person's own instructions, then those of the project from its root down to the folder. The nearest comes last. */
async function readRules({ cwd, home = os.homedir() } = {}) {
  const own = await readIn(path.join(home, ".tron"));
  const files = own ? [{ ...own, name: `~/.tron/${path.basename(own.path)}`, own: true }] : [];
  const folders = await foldersOf(cwd);
  for (const folder of folders) {
    const found = await readIn(folder, folders[0]);
    if (found && found.path !== own?.path) files.push({ ...found, name: path.relative(folders[0], found.path).split(path.sep).join("/") });
  }
  return files;
}

/** What lies in a folder, nearest first, folders with a slash. Of the home folder and the whole disk only the top. */
async function listFiles(cwd, home = os.homedir()) {
  const folder = cwd && path.isAbsolute(cwd) ? await fs.realpath(cwd).catch(() => "") : "";
  if (!folder) return [];
  const top = folder === (await fs.realpath(home).catch(() => home)) || path.dirname(folder) === folder;
  const found = [];
  let level = [""];
  for (let depth = 1; level.length && depth <= (top ? 1 : DEEPEST); depth++) {
    const next = [];
    for (const at of level) {
      const entries = await fs.readdir(path.join(folder, at), { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (NOT_LISTED.includes(entry.name)) continue;
        const name = `${at}${entry.name}${entry.isDirectory() ? "/" : ""}`;
        if (found.push(name) === MOST_FILES) return found;
        if (entry.isDirectory()) next.push(name);
      }
    }
    level = next;
  }
  return found;
}

// The scripts for a machine reached through SSH. They are handed over in single quotes, so they contain none.
// A command over SSH starts in the home folder, wherever the shell of the same connection has gone since.
// That shell is the nearest relative with a terminal.
const FIND_FOLDER = `
shell=$TRON_SHELL
[ -n "$shell" ] || shell=$( (ps -A -o pid=,ppid=,tty=,comm= 2>/dev/null || ps -o pid,ppid,tty,comm 2>/dev/null) | awk -v me=$$ "
  { up[\\$1] = \\$2; tty[\\$1] = \\$3; name[\\$1] = \\$4; all[NR] = \\$1 }
  END {
    for (i = 0; i < 6 && me > 1; i++) {
      line[me]
      me = up[me]
      for (n = 1; n <= NR; n++) {
        p = all[n]
        if (up[p] == me && !(p in line) && tty[p] !~ /^[?-]/ && name[p] ~ /(sh|nu)\\$/) { print p; exit }
      }
    }
  }")
folder=
[ -n "$shell" ] && folder=$(readlink "/proc/$shell/cwd" 2>/dev/null || lsof -a -d cwd -Fn -p "$shell" 2>/dev/null | sed -n "s/^n//p")
[ -d "$folder" ] || folder=$(pwd)
`;

const READ_RULES = `
show() {
  for name in ${NAMES.join(" ")}; do
    file=$1/$name
    [ -f "$file" ] && [ -r "$file" ] || continue
    if [ -n "$root" ] && [ -L "$file" ]; then
      case "$(readlink -f "$file" 2>/dev/null)" in "\${root%/}"/*) ;; *) continue ;; esac
    fi
    printf "%s%s\\n" "$mark" "$file"
    head -c ${LIMIT} "$file"
    echo
    return
  done
}
mark=$1 root=
show "$HOME/.tron"
cd -P "$folder" 2>/dev/null || exit 0
here=$(pwd -P)
root=$here up=$here
while :; do
  [ -e "$up/.git" ] && root=\${up:-/} && break
  [ -n "$up" ] || break
  up=\${up%/*}
done
printf "%s\\n%s\\n" "$mark" "$root"
at=\${root%/}
rest=\${here#"$at"}
show "$at"
while [ -n "\${rest#/}" ]; do
  rest=\${rest#/}
  at=$at/\${rest%%/*}
  case "$rest" in */*) rest=/\${rest#*/} ;; *) rest= ;; esac
  show "$at"
done
`;

const LIST_FILES = `
printf "%s\\n" "$1"
cd -P "$folder" 2>/dev/null || exit 0
deep=${DEEPEST}
case "$(pwd -P)" in / | "$(cd -P && pwd -P)") deep=1 ;; esac
find . -mindepth 1 -maxdepth "$deep" \\( ${NOT_LISTED.map((name) => `-name "${name}"`).join(" -o ")} \\) -prune -o -type d -exec printf "%s/\\n" {} + -o -print 2>/dev/null | head -n 5000
`;

const run = (script, mark = "") => `sh -c '${script}' tron '${mark}'`;

/** A script without single quotes for the other end of an SSH connection. It finds the folder of the shell in $folder, and `word` in $1. */
const inFolderOfShell = (script, word) => `sh -c '${FIND_FOLDER}${script}' tron '${word.replaceAll("'", "'\\''")}'`;

/** Prints the folder the shell of an SSH connection is in. */
const folderCommand = run(`${FIND_FOLDER}printf "%s\\n" "$folder"`);

function parseRules(printed, mark) {
  const files = [];
  let root;
  for (const block of printed.split(mark).slice(1)) {
    const at = block.indexOf("\n");
    const file = block.slice(0, at);
    const text = block.slice(at + 1, -1).replace(/^\uFEFF/, "").replace(/\uFFFD+$/, "");
    if (!file) root = text.replace(/\/$/, "");
    else if (text.trim() && !text.includes("\0") && !files.some((f) => f.path === file)) {
      const own = root === undefined;
      const name = own ? `~/.tron/${path.posix.basename(file)}` : file.slice(root.length + 1);
      files.push({ path: file, name, text, cut: Buffer.byteLength(text) > LIMIT - 4, ...(own && { own }) });
    }
  }
  return files;
}

/** What readRules would find in the folder of the shell at the other end. */
async function readRulesOver(exec) {
  // Nobody who wrote one of the files can know this word.
  const mark = randomUUID();
  return parseRules((await exec(run(FIND_FOLDER + READ_RULES, mark))).stdout, mark);
}

const depthOf = (name) => name.slice(0, -1).split("/").length;

/** What listFiles would find in the folder of the shell at the other end. */
async function listFilesOver(exec) {
  const mark = randomUUID();
  const [, printed = ""] = (await exec(run(FIND_FOLDER + LIST_FILES, mark))).stdout.split(`${mark}\n`);
  const names = printed.split("\n").filter(Boolean).map((name) => name.replace(/^\.\//, ""));
  return names.sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : 1)).slice(0, MOST_FILES);
}

module.exports = { NOT_LISTED, listFiles, listFilesOver, inFolderOfShell, foldersOf, readRules, readRulesOver, folderCommand, within };
