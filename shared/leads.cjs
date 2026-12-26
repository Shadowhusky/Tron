// Where a text leads on the disk, for the links in what a terminal shows. The names that are there tell where a path
// ends, so nothing in a name can confuse it: no space, no quote and no letter of any language.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { git, locate, parts, plainEnv } = require("./git.cjs");
const { NOT_LISTED } = require("./project.cjs");

const WINDOWS = process.platform === "win32";
const MAC = process.platform === "darwin";
const MOST_ASKS = 400;
const LONGEST = 1000;
const MOST_NAMES = 20;

/** macOS and Windows find a name in any case, and macOS also with its accents written apart. */
const alike = WINDOWS || MAC ? (name) => name.normalize("NFC").toLowerCase() : (name) => name;
const slashes = WINDOWS ? /[\\/]/ : /\//;

/** What of a text can be the start of a longer name. Programs that cut one put dots there. */
const stubOf = (rest) => rest.split(/…|\.{3}/, 1)[0].trimEnd();

/** Names that the text begins with, the longest first, and those that begin like the text. */
function namesFor(rest, names, nameOf = (name) => name) {
  const text = alike(rest);
  const stub = alike(stubOf(rest));
  const whole = [];
  const longer = [];
  for (const one of names) {
    const name = alike(nameOf(one));
    if (text.startsWith(name)) whole.push(one);
    else if (stub && longer.length < MOST_NAMES && name.startsWith(stub)) longer.push(one);
  }
  return [...whole.sort((a, b) => nameOf(b).length - nameOf(a).length), ...longer].slice(0, MOST_NAMES);
}

/**
 * Looking into some folders makes macOS ask for a permission, and on Windows a name can lead to another computer, which
 * gets to know who asks. A text that somebody else has printed is no reason for either. Where the session works it is fine.
 */
function isShut(at, folders, home) {
  if (/^(?:[\\/]{2}|\/net\/|\/Network\/)/.test(at)) return true;
  if (!MAC) return false;
  const top = [path.join(home, "Desktop"), path.join(home, "Documents"), path.join(home, "Downloads"), path.join(home, "Library"), path.join(home, "Movies"), path.join(home, "Music"), path.join(home, "Pictures"), /^\/Volumes\/[^/]+/.exec(at)?.[0]].find(
    (place) => place && (at === place || at.startsWith(`${place}/`)),
  );
  return !!top && !folders.some((folder) => folder === top || folder.startsWith(`${top}/`));
}

function once(look) {
  const seen = new Map();
  return (key) => {
    if (!seen.has(key)) seen.set(key, look(key));
    return seen.get(key);
  };
}

/**
 * Goes as far as each text leads: into every folder that it names in full, up to `used`. `names` are what is there and
 * fits the rest. Null for a text that leads nowhere.
 */
async function follow({ folders, asks }, home = os.homedir()) {
  const isFolder = once((at) => fs.stat(at).then((about) => about.isDirectory(), () => false));
  const entriesOf = once((at) => fs.readdir(at, { withFileTypes: true }).catch(() => []));
  const isIn = async (at, entry) => entry.isDirectory() || (entry.isSymbolicLink() && (await isFolder(path.join(at, entry.name))));
  return Promise.all(
    asks.slice(0, MOST_ASKS).map(async ({ folder, text }) => {
      let at = path.normalize(String(folders[folder]).replace(/^~(?=$|[/\\])/, () => home));
      if (!path.isAbsolute(at)) return null;
      const all = String(text).slice(0, LONGEST);
      let used = 0;
      for (;;) {
        if (isShut(at, folders, home)) return { folder: at, used, names: [], shut: true };
        const length = all.slice(used).search(slashes);
        if (length < 0) break;
        const next = path.join(at, all.slice(used, used + length));
        if (length && (length > 255 || !(await isFolder(next)))) break;
        at = next;
        used += length + 1;
      }
      const rest = all.slice(used);
      const found = rest.trim() ? namesFor(rest, await entriesOf(at), (entry) => entry.name) : [];
      if (!used && !found.length) return null;
      return { folder: at, used, names: await Promise.all(found.map(async (entry) => ({ name: entry.name, isDirectory: await isIn(at, entry) }))) };
    }),
  );
}

/** The same at the other end of an SSH connection. A folder and a text follow each other in the arguments. */
const FOLLOW = `while [ $# -gt 1 ]; do at=$1; rest=$2; shift 2; case $at in "~" | "~/"*) at=$HOME\${at#"~"} ;; esac; while :; do case $rest in */*) name=\${rest%%/*} ;; *) break ;; esac; if [ "$name" ]; then [ -d "\${at%/}/$name" ] || break; at=\${at%/}/$name; fi; rest=\${rest#*/}; done; printf "%s\\0%s\\0" "$at" "\${#rest}"; if [ "$rest" ] && cd "$at" 2>/dev/null; then stub=\${rest%%…*}; stub=\${stub%%...*}; for f in * .*; do case $f in . | ..) continue ;; esac; case $rest in "$f"*) ;; *) [ "$stub" ] || continue; case $f in "$stub"*) ;; *) continue ;; esac ;; esac; if [ -d "$f" ]; then printf "%s/\\0" "$f"; elif [ -e "$f" ] || [ -L "$f" ]; then printf "%s\\0" "$f"; fi; done; fi; printf "\\0"; done`;

const followWords = ({ folders, asks }) => asks.slice(0, MOST_ASKS).flatMap(({ folder, text }) => [folders[folder], String(text).slice(0, LONGEST)]);

function readFollowed(said, { asks }) {
  const words = said.split("\0");
  let next = 0;
  return asks.slice(0, MOST_ASKS).map(({ text }) => {
    const folder = words[next++];
    const left = Number(words[next++]);
    const names = [];
    while (words[next]) names.push(words[next++]);
    next++;
    const all = String(text).slice(0, LONGEST);
    // The other end counts bytes.
    const used = Buffer.from(all).subarray(0, Buffer.byteLength(all) - left).toString().length;
    const fitting = namesFor(all.slice(used), names, (name) => name.replace(/\/$/, ""));
    if (!folder || (!used && !fitting.length)) return null;
    return { folder, used, names: fitting.map((name) => ({ name: name.replace(/\/$/, ""), isDirectory: name.endsWith("/") })) };
  });
}

const MOST_FILES = 300_000;
const MOST_FOUND = 40;
/** A list this old is good enough for an answer, while a new one is on its way. One with a name that is missing is not. */
const FRESH_MS = 5_000;
const KEPT_MS = 5 * 60_000;
/** Outside of a repository everything has to be looked at. */
const WALK = { files: 20_000, ms: 1_500 };

/** For each project its files in one text, which takes a tenth of the room of a list. */
const projects = new Map();

async function walk(top) {
  const until = Date.now() + WALK.ms;
  const files = [];
  let level = [""];
  while (level.length && files.length < WALK.files && Date.now() < until) {
    const next = [];
    for (const at of level) {
      if (Date.now() > until) break;
      for (const entry of await fs.readdir(path.join(top, at), { withFileTypes: true }).catch(() => [])) {
        if (NOT_LISTED.includes(entry.name)) continue;
        if (entry.isDirectory()) next.push(`${at}${entry.name}/`);
        else files.push(at + entry.name);
      }
    }
    level = next;
  }
  return files;
}

const listed = (top) => git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: top, env: plainEnv(os.tmpdir()), entries: MOST_FILES }).then(({ out }) => parts(out), () => null);

async function listProject(top, isRepo) {
  const files = (isRepo && (await listed(top))) || (await walk(top));
  return `\0${files.join("\0")}\0`;
}

function filesOf(top, isRepo) {
  const known = projects.get(top) ?? { list: "", at: 0, loading: null, end: undefined };
  projects.set(top, known);
  clearTimeout(known.end);
  known.end = setTimeout(() => projects.delete(top), KEPT_MS);
  known.end.unref?.();
  known.renew = () =>
    (known.loading ??= listProject(top, isRepo)
      .then((list) => Object.assign(known, { list, at: Date.now() }), () => {})
      .finally(() => (known.loading = null)));
  return known;
}

function namedIn(list, name) {
  const found = [];
  for (let at = list.indexOf(`${name}\0`); at > 0 && found.length < MOST_FOUND; at = list.indexOf(`${name}\0`, at + 1)) {
    if (list[at - 1] === "/" || list[at - 1] === "\0") found.push(list.slice(list.lastIndexOf("\0", at - 1) + 1, at + name.length));
  }
  return found;
}

/** Whoever wants to know where a name leads waits no longer for the list. It is there the next time. */
const PATIENCE_MS = 1_500;
const orLater = (list) => {
  let late;
  return Promise.race([list, new Promise((resolve) => (late = setTimeout(resolve, PATIENCE_MS)))]).finally(() => clearTimeout(late));
};

/** The files of the project around a folder that are called like this, from its top on. `later`: the list is still on its way, and one of them may be in it. */
async function named({ folder, names }, home = os.homedir()) {
  const at = path.isAbsolute(String(folder)) ? await fs.realpath(folder).catch(() => "") : "";
  if (!at || at === path.parse(at).root || at === (await fs.realpath(home).catch(() => home))) return { top: "", files: [] };
  const repo = await locate(at).catch(() => null);
  const top = repo?.top ?? at;
  const project = filesOf(top, !!repo);
  const wanted = [...new Set(names.map(String))].filter((name) => name && !/[/\0]/.test(name)).slice(0, 30);
  if (!project.at) await orLater(project.renew());
  const look = () => wanted.flatMap((name) => namedIn(project.list, name));
  let files = look();
  const misses = () => wanted.some((name) => !files.some((file) => file === name || file.endsWith(`/${name}`)));
  if (project.at && Date.now() - project.at > FRESH_MS) {
    const renewed = project.renew();
    if (misses()) {
      await orLater(renewed);
      files = look();
    }
  }
  // git writes them with / on Windows too.
  return { top: path.normalize(top), files: files.slice(0, MOST_FOUND).map((file) => path.normalize(file)), later: !!project.loading && misses() };
}

const NAMED = `cd "$at" 2>/dev/null || exit 1; case $(pwd -P) in / | "$(cd -P && pwd -P)") exit 0 ;; esac; shift 2; [ $# -gt 0 ] || exit 0; top=$(git rev-parse --show-toplevel 2>/dev/null); if [ "$top" ]; then cd "$top" || exit 1; printf "%s\\0" "$top"; for n; do set -- "$@" ":(glob)**/$n"; shift; done; git -c core.fsmonitor=false ls-files -z -co --exclude-standard -- "$@" 2>/dev/null; else printf "%s\\0" "$(pwd -P)"; for n; do set -- "$@" -o -name "$n"; shift; done; shift; find . \\( ${NOT_LISTED.map((name) => `-name "${name}"`).join(" -o ")} \\) -prune -o ! -type d \\( "$@" \\) -exec printf "%s\\0" {} + 2>/dev/null; fi; :`;

const namedWords = ({ names }) => [...new Set(names.map(String))].filter((name) => name && !/[/\0\n]/.test(name)).slice(0, 30).map((name) => name.replace(/[\\*?[\]]/g, "\\$&"));

function readNamed(said) {
  const [top = "", ...files] = said.split("\0").slice(0, -1);
  return { top, files: [...new Set(files)].map((file) => file.replace(/^\.\//, "")).slice(0, MOST_FOUND) };
}

module.exports = { FOLLOW, follow, followWords, NAMED, named, namedWords, readFollowed, readNamed, isShut };
