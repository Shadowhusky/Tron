// Where a shell is, and what people wrote down there for coding agents.
// Used by the Electron main process and by the web host.
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const NAMES = ["AGENTS.md", "CLAUDE.md"];
/** Bytes read of one file. */
const LIMIT = 32 * 1024;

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

// The scripts for a machine reached through SSH. They are handed over in single quotes, so they contain none.
// A command over SSH starts in the home folder, wherever the shell of the same connection has gone since.
// That shell is the nearest relative with a terminal.
const FIND_FOLDER = `
shell=$( (ps -A -o pid=,ppid=,tty=,comm= 2>/dev/null || ps -o pid,ppid,tty,comm 2>/dev/null) | awk -v me=$$ "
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

const run = (script, mark = "") => `sh -c '${script}' tron '${mark}'`;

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

module.exports = { foldersOf, readRules, readRulesOver, folderCommand, within };
