const path = require("path");
const crypto = require("crypto");
const { fs, git, parts, isSafeName, readSettings, readText, lstat, GitError, WINDOWS, MB } = require("./git.cjs");

const NOTHING = {
  sha1: { file: "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", tree: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" },
  sha256: {
    file: "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
    tree: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
  },
};

/** Put there by a package manager or the system, and never what a change is about. */
const LEFT_OUT = [
  "node_modules/", "bower_components/", ".pnpm-store/", ".venv/", "venv/", "__pycache__/", ".tox/", ".gradle/", "Pods/", ".bundle/",
  ".DS_Store", "Thumbs.db", "desktop.ini",
];

const TOO_LARGE = 5 * MB;
const LONGEST_LINE = 1000;

const keyOf = (top) => crypto.createHash("sha256").update(top).digest("hex").slice(0, 16);

const isOn = (value, otherwise) => (value === undefined ? otherwise : /^(true|yes|on|1)$/i.test(value));

/** Whether names that differ only in case are the same file here. */
async function mixesCase(top) {
  const name = path.basename(top);
  const other = name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase();
  if (name === other) return WINDOWS || process.platform === "darwin";
  const [here, there] = await Promise.all([lstat(top), lstat(path.join(path.dirname(top), other))]);
  return !!there && here?.ino === there.ino && here?.dev === there.dev;
}

/** Two looks with the same stamp saw the same file. */
const stampOf = (stat) => `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.mode}`;

const settingsText = (sections) =>
  Object.entries(sections)
    .map(([name, values]) => `[${name}]\n${Object.entries(values).filter(([, v]) => v !== undefined).map(([k, v]) => `\t${k} = ${v}\n`).join("")}`)
    .join("");

/**
 * A git folder of our own for looking at somebody's project. It uses the files and objects of the project
 * and none of its settings, except the few that say how names and line ends are written.
 */
class View {
  constructor(dir, place, { plain, person }) {
    this.place = place;
    this.dir = path.join(dir, keyOf(place.top));
    this.plain = plain;
    this.person = person;
    this.format = "sha1";
    this.extra = [];
    /** Files that stand in a copy in full while git has a note about them: { name: stamp }. */
    this.placed = {};
    this.prepared = null;
    this.count = 0;
  }

  async prepare() {
    const { place, dir, plain } = this;
    const from = place.gitDir ? [[place.common, "config"], [place.gitDir, "config.worktree"], [place.common, "info/exclude"], [place.common, "info/attributes"]] : [];
    const stamp = JSON.stringify(await Promise.all(from.map(async (file) => (await lstat(path.join(...file)))?.mtimeMs)));
    if (this.prepared === stamp) return;
    const own = new Map();
    for (const [folder, name] of from.slice(0, 2)) {
      const file = path.join(folder, name);
      if ((await readText(file)) !== null) for (const [key, value] of await readSettings(["--file", file, "--no-includes", "--list"], plain, folder)) own.set(key, value);
    }
    const person = await this.person();
    this.format = own.get("extensions.objectformat") === "sha256" ? "sha256" : "sha1";
    this.executables = isOn(own.get("core.filemode"), !WINDOWS);
    this.filters = new Set([...own.keys(), ...person.keys()].map((key) => /^filter\.(.+)\.(?:clean|process)$/.exec(key)?.[1]).filter(Boolean));
    this.ignoresCase = await mixesCase(place.top);
    const crlf = own.get("core.autocrlf") ?? person.get("core.autocrlf");
    const eol = own.get("core.eol") ?? person.get("core.eol");
    this.converts = /^input$/i.test(crlf ?? "") || isOn(crlf, false);
    await Promise.all(["objects", "refs", "info"].map((name) => fs.promises.mkdir(path.join(dir, name), { recursive: true, mode: 0o700 })));
    const write = (name, text) => fs.promises.writeFile(path.join(dir, name), text, { mode: 0o600 });
    await write("HEAD", "ref: refs/heads/none\n");
    await write(
      "config",
      settingsText({
        core: {
          repositoryformatversion: this.format === "sha256" ? 1 : 0,
          bare: false,
          filemode: this.executables,
          symlinks: isOn(own.get("core.symlinks"), !WINDOWS),
          ignorecase: this.ignoresCase,
          precomposeunicode: process.platform === "darwin" ? isOn(own.get("core.precomposeunicode"), true) : undefined,
          autocrlf: /^input$/i.test(crlf ?? "") ? "input" : isOn(crlf, false),
          eol: /^(lf|crlf|native)$/i.test(eol ?? "") ? eol : undefined,
          safecrlf: false,
          bigFileThreshold: TOO_LARGE,
        },
        ...(this.format === "sha256" && { extensions: { objectformat: "sha256" } }),
      }),
    );
    await write("info/exclude", [...LEFT_OUT, (place.gitDir && (await readText(path.join(place.common, "info/exclude")))) || ""].join("\n"));
    await write("info/attributes", (place.gitDir && (await readText(path.join(place.common, "info/attributes")))) || "");
    this.extra = ["excludesFile", "attributesFile"].flatMap((name) => {
      const file = own.get(`core.${name.toLowerCase()}`) ?? person.get(`core.${name.toLowerCase()}`);
      return file ? ["-c", `core.${name}=${file.replace(/^~(?=\/|\\)/, person.home)}`] : [];
    });
    this.prepared = stamp;
  }

  git(args, { index, ...options } = {}) {
    const env = { ...this.plain, GIT_DIR: this.dir, GIT_WORK_TREE: this.place.top };
    if (index) env.GIT_INDEX_FILE = index.file;
    // In quotes, because a folder may have a colon in its name.
    if (this.place.gitDir) env.GIT_ALTERNATE_OBJECT_DIRECTORIES = JSON.stringify(path.join(this.place.common, "objects"));
    return git([...this.extra, ...args], { cwd: this.place.top, ...options, env });
  }

  /** For questions about branches and commits, which only the project's own folder can answer. */
  ask(args, options) {
    return git(args, { cwd: this.place.top, ...options, env: { ...this.plain, GIT_DIR: this.place.gitDir } });
  }

  /** A copy of the project's index, so that git never writes to the real one. */
  async takeIndex() {
    await this.prepare();
    const file = path.join(this.dir, `index-${process.pid}-${++this.count}`);
    const from = this.place.gitDir && path.join(this.place.gitDir, "index");
    for (let i = 0; i < 5; i++) {
      const stat = from && (await lstat(from));
      if (!stat?.isFile()) return { file, stamp: "" };
      await fs.promises.copyFile(from, file, fs.constants.COPYFILE_FICLONE);
      const now = await lstat(from);
      if (now?.ino !== stat.ino || now.mtimeMs !== stat.mtimeMs || now.size !== stat.size) continue;
      // Git looks closer at files that changed in the second its index was written, so the copy has to carry the same time.
      const written = Math.floor(stat.mtimeMs / 1000);
      await fs.promises.utimes(file, written, written);
      for (const name of await fs.promises.readdir(this.place.gitDir))
        if (/^sharedindex\.[0-9a-f]+$/.test(name)) await fs.promises.copyFile(path.join(this.place.gitDir, name), path.join(this.dir, name));
      await this.overlook({ file }, await this.stillPlaced());
      return { file, stamp: `${stat.ino}:${stat.size}:${stat.mtimeMs}` };
    }
    throw new GitError("slow", "The index keeps changing");
  }

  async overlook(index, names) {
    if (names.length) await this.git(["update-index", "-z", "--assume-unchanged", "--stdin"], { index, input: names.map((name) => `${name}\0`).join("") });
  }

  /** Files placed in a copy that nobody has touched. Git has only a note about them. */
  async stillPlaced() {
    const names = Object.keys(this.placed);
    const stats = await Promise.all(names.map((name) => lstat(path.join(this.place.top, name), { bigint: true })));
    return names.filter((name, i) => stats[i] && stampOf(stats[i]) === this.placed[name]);
  }

  /** Which of these files go through a program of the repository, like large ones that git only keeps a note about. */
  async filtered(index, names) {
    if (!names.length || !this.filters.size) return [];
    const { out } = await this.git(["check-attr", "-z", "--stdin", "filter"], { index, input: names.map((name) => `${name}\0`).join(""), limit: 512 * MB });
    return parts(out).filter((_, i, all) => i % 3 === 0 && this.filters.has(all[i + 2]));
  }

  /** Which of these files git keeps without CR, however their lines end here. */
  async converted(names) {
    if (!names.length) return new Set();
    const { out } = await this.git(["check-attr", "-z", "--stdin", "text", "eol"], { input: names.map((name) => `${name}\0`).join(""), limit: 512 * MB });
    const said = parts(out);
    return new Set(names.filter((_, i) => {
      const [text, eol] = [said[i * 6 + 2], said[i * 6 + 5]];
      return text === "set" || text === "auto" || (text === "unspecified" && (this.converts || eol !== "unspecified"));
    }));
  }

  /**
   * Git compares files that were written in the same second as its index. Without the program they go through they
   * never look the same, so time and size have to do.
   */
  async sameAfterAll(index, names) {
    const known = await this.known(index, await this.filtered(index, names));
    const same = [];
    for (const [name, { size, written }] of known) {
      const stat = await lstat(path.join(this.place.top, name));
      if (stat?.size === size && Math.floor(stat.mtimeMs / 1000) === written) same.push(name);
    }
    await this.overlook(index, same);
    return new Set(same);
  }

  /** What cannot be removed now goes with the whole folder at the next start. */
  async drop(index) {
    if (index) await Promise.all([index.file, `${index.file}.lock`].map((file) => fs.promises.rm(file, { force: true }).catch(() => {})));
  }

  async withIndex(use) {
    const index = await this.takeIndex();
    try {
      return await use(index);
    } finally {
      await this.drop(index);
    }
  }

  /** Tracked files that are not what the index says, or may not be. */
  async changed(index) {
    if (!this.place.gitDir) return [];
    const { out } = await this.git(["diff-files", "--raw", "-z", "--no-renames", "--ignore-submodules=all"], { index });
    const names = [...new Set(parts(out).filter((_, i) => i % 2))].filter(isSafeName);
    const same = await this.sameAfterAll(index, names);
    return names.filter((name) => !same.has(name));
  }

  /** Files git does not know and does not ignore. Other repositories in the folder end with a slash. */
  async others(index, entries) {
    const { out } = await this.git(["ls-files", "-z", "-o", "--exclude-standard"], { index, entries });
    return parts(out);
  }

  /** What is ignored, as few names as possible: a folder that is ignored as a whole stands for everything in it. */
  async hidden(index) {
    const { out } = await this.git(["ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory"], { index });
    return parts(out).filter((name, i, all) => !(name.endsWith("/") && all[i + 1]?.startsWith(name)));
  }

  /** What the index says about some files, or about all of them. */
  async known(index, names) {
    const found = new Map();
    if (!this.place.gitDir || names?.length === 0) return found;
    const some = names && names.join().length < 8000 ? names : [];
    const { out } = await this.git(["ls-files", "-z", "-s", "--debug", "--", ...some], { index, limit: 512 * MB });
    // "100644 <id> 0\t<name>\0" and then a few lines with the time and the size among them.
    const text = out.toString("utf8");
    const wanted = names && !some.length ? new Set(names) : null;
    for (const [, mode, id, stage, name, written, size] of text.matchAll(/(\d{6}) ([0-9a-f]{40,64}) (\d)\t([^\0]*)\0[^\0]*?mtime: (\d+)[^\0]*?size: (\d+)[^\n]*\n/g))
      if (stage === "0" && mode !== "160000" && (!wanted || wanted.has(name)) && isSafeName(name)) found.set(name, { mode, id, size: +size, written: +written });
    return found;
  }

  /** Contents out of the project's own store. */
  async contents(ids) {
    const found = new Map();
    if (!ids.length) return found;
    const { out } = await this.git(["cat-file", "--batch"], { input: `${ids.join("\n")}\n`, limit: 512 * MB, time: 30_000 });
    for (let at = 0; at < out.length; ) {
      const end = out.indexOf(10, at);
      const [id, type, size] = out.toString("latin1", at, end).split(" ");
      at = end + 1;
      if (type !== "blob") continue;
      found.set(id, out.subarray(at, at + +size));
      at += +size + 1;
    }
    return found;
  }

  async head() {
    const { out } = await this.ask(["rev-parse", "--verify", "-q", "HEAD^{commit}"], { codes: [0, 1] });
    return out.toString().trim() || null;
  }

  async branch() {
    const text = (await readText(path.join(this.place.gitDir, "HEAD"))) ?? "";
    const name = /^ref: refs\/heads\/(.+)\n?$/.exec(text)?.[1];
    if (name !== ".invalid") return name ?? null;
    return (await this.ask(["symbolic-ref", "-q", "--short", "HEAD"], { codes: [0, 1] })).out.toString().trim() || null;
  }

  /** The main branch and the commit where this work left it, or null when there is nothing to compare with. */
  async main() {
    const [head, here] = await Promise.all([this.head(), this.branch()]);
    if (!head) return null;
    const remote = "refs/remotes/origin/";
    const { out } = await this.ask([
      "for-each-ref", "--format=%(refname) %(symref)",
      ...["HEAD", "main", "master"].map((name) => remote + name), "refs/heads/main", "refs/heads/master",
    ]);
    const refs = new Map(out.toString().trim().split("\n").map((line) => line.split(" ")));
    const set = refs.get(`${remote}HEAD`)?.slice(remote.length);
    const name = set || ["main", "master"].find((n) => refs.has(`refs/heads/${n}`) || refs.has(remote + n));
    if (!name) return null;
    const from = [name !== here && `refs/heads/${name}`, remote + name].filter(Boolean);
    const known = (await this.ask(["for-each-ref", "--format=%(refname)", ...from])).out.toString().trim().split("\n").filter(Boolean);
    if (!known.length) return null;
    const base = (await this.ask(["merge-base", "HEAD", ...known], { codes: [0, 1] })).out.toString().trim().split("\n")[0];
    if (!base) return null;
    return { name: known.includes(`refs/heads/${name}`) ? name : `origin/${name}`, base };
  }

  /** Puts new files and conflicts into our copy of the index, so that git compares them like any other file. */
  async include(index, limit) {
    const { out } = await this.git(["ls-files", "-z", "-t", "-o", "-u", "--exclude-standard"], { index, entries: limit });
    const names = new Set(parts(out).map((line) => (line.startsWith("? ") ? line.slice(2) : line.slice(line.indexOf("\t") + 1))));
    const input = [...names].filter(isSafeName).map((name) => `100644 ${NOTHING[this.format].file} 0\t${name}\0`).join("");
    if (input) await this.git(["update-index", "-z", "--add", "--replace", "--index-info"], { index, input });
  }

  async diff(index, against, options) {
    const read = () => readDiff((args, more) => this.git(args, { index, time: 12_000, ...more }), [against], options);
    const files = await read();
    const same = await this.sameAfterAll(index, files.filter(({ kind }) => kind === "M").map((file) => file.path));
    return same.size ? read() : files;
  }

  get noTree() {
    return NOTHING[this.format].tree;
  }
}

async function readDiff(run, trees, { patch = false, renames = true, names = [], limit } = {}) {
  const how = [renames ? "-M" : "--no-renames", ...(patch ? ["-p", "-U3", "--inter-hunk-context=3"] : [])];
  const { out } = await run([
    "diff", "--raw", "--numstat", "-z", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", ...how, ...trees, "--", ...names,
  ], limit && { limit });
  return parseDiff(out);
}

function parseDiff(out) {
  let at = 0;
  const next = () => {
    const end = out.indexOf(0, at);
    const text = out.toString("utf8", at, end);
    at = end + 1;
    return text;
  };
  const files = [];
  const byName = new Map();
  while (out[at] === 58) {
    const [before, after, , , kind] = next().slice(1).split(" ");
    const first = next();
    const second = /^[RC]/.test(kind) ? next() : null;
    const file = { path: second ?? first, ...(second && { from: first }), kind: kind[0], modes: [before, after], added: 0, removed: 0, hunks: [] };
    files.push(file);
    byName.set(file.path, file);
  }
  while (at < out.length && out[at] !== 0) {
    const [, added, removed, name] = /^(\S+)\t(\S+)\t([^]*)$/.exec(next());
    if (!name) next();
    const file = byName.get(name || next());
    if (!file) continue;
    if (added === "-") file.binary = true;
    else Object.assign(file, { added: +added, removed: +removed });
  }
  readPatch(out.toString("utf8", at + 1), files);
  return files.filter((file) => isSafeName(file.path));
}

/** Files come in the same order as in the list before. One that became a link, or the other way round, comes twice. */
function readPatch(text, files) {
  const order = files.flatMap((file) => (file.kind === "T" ? [file, file] : [file]));
  let file = null;
  let hunk = null;
  let was = 0;
  let is = 0;
  for (let start = 0; start < text.length; ) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    const sign = text[start];
    if ((was > 0 || is > 0) && sign !== "\\") {
      if (sign !== "+") was--;
      if (sign !== "-") is--;
      const stop = text[end - 1] === "\r" ? end - 1 : end;
      hunk.lines.push(stop - start > LONGEST_LINE + 1 ? `${text.slice(start, start + LONGEST_LINE + 1)}…` : text.slice(start, stop));
    } else if (sign === "\\") hunk?.lines.push("\\");
    else if (text.startsWith("diff --git ", start)) file = order.shift();
    else if (text.startsWith("@@ ", start)) {
      const [, a, b = "1", c, d = "1"] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text.slice(start, end));
      was = +b;
      is = +d;
      hunk = { was: +a, is: +c, lines: [] };
      file?.hunks.push(hunk);
    }
    start = end + 1;
  }
}

module.exports = { View, readDiff, parseDiff, keyOf, stampOf, LEFT_OUT, NOTHING, TOO_LARGE };
