const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { fs, git, parts, isSafeName, isInside, locate, lstat, GitError, WINDOWS, MB } = require("./git.cjs");
const { keyOf } = require("./changesView.cjs");
const { readJson, writeJson } = require("./changesStore.cjs");
const { Folder, same, each } = require("./changesFolder.cjs");
const { change } = require("./changesUndo.cjs");

/** A copy may carry larger files than a request can take back. */
const LIMITS = { files: 50_000, bytes: 1024 * MB, file: 200 * MB };
const ALONG = { files: 20_000, bytes: 1024 * MB };

/** What is installed beside these files. Programs look for it from their own folder, so it works in a copy as well. */
const INSTALLED = new Map([["package.json", "node_modules"], ["composer.json", "vendor"], ["Cargo.toml", "target"]]);
/** Nobody waits longer than that for all of it. */
const CLONING_MS = 20_000;

const isFile = (stat) => stat?.isFile() || stat?.isSymbolicLink();
const plain = (entry) => entry && { mode: entry.mode, perm: entry.perm, size: entry.size, oid: entry.oid };

const CR = 13;
const LF = 10;

/** How the lines of a text end. Undefined when they do not all end alike, or when it is no text. */
function lineEndOf(content) {
  if (!content || content.includes(0)) return undefined;
  let all = 0;
  let long = 0;
  for (let at = content.indexOf(LF); at >= 0; at = content.indexOf(LF, at + 1)) {
    all++;
    if (content[at - 1] === CR) long++;
  }
  if (!all || (long && long < all)) return undefined;
  return long ? "\r\n" : "\n";
}

const withLineEnd = (content, end) => Buffer.from(content.toString("latin1").replace(/\r?\n/g, end), "latin1");

/** Copies one file or link. A link keeps its target, wherever the copy stands. */
async function copyFile(from, to) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  const stat = await fs.promises.lstat(from);
  if (stat.isSymbolicLink()) return fs.promises.symlink(path.resolve(path.dirname(from), await fs.promises.readlink(from)), to);
  await fs.promises.copyFile(from, to, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
}

const driveOf = async (folder) => (await fs.promises.stat(folder).catch(() => null))?.dev;
/** The top folder of the drive that something is on. */
async function topOfDrive(folder, on = driveOf) {
  const drive = await on(folder);
  let top = folder;
  for (let up = path.dirname(top); up !== top && (await on(up)) === drive; up = path.dirname(top)) top = up;
  return top;
}

const program = (name, args, timeout) => new Promise((resolve) => execFile(name, args, { timeout }, (error, out) => resolve(error ? null : out)));

const MAC = process.platform === "darwin";
/** Node cannot clone or fail there, it copies then. */
const CLONES_ON_MAC = `function run([folder]) {
  ObjC.import("Foundation");
  const answer = Ref();
  $.NSURL.fileURLWithPath(folder).getResourceValueForKeyError(answer, $.NSURLVolumeSupportsFileCloningKey, null);
  return ObjC.unwrap(answer[0]);
}`;
/** Whether files can be cloned here, which takes no time and no room: both share it until one of them changes. */
async function canClone(folder) {
  if (MAC) return (await program("/usr/bin/osascript", ["-l", "JavaScript", "-e", CLONES_ON_MAC, folder], 5_000))?.trim() === "true";
  const [from, to] = [1, 2].map(() => path.join(folder, `.probe-${crypto.randomUUID()}`));
  try {
    await fs.promises.writeFile(from, "x", { mode: 0o600 });
    await fs.promises.copyFile(from, to, fs.constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  } finally {
    await Promise.all([from, to].map((file) => fs.promises.rm(file, { force: true }).catch(() => {})));
  }
}

/** From a folder upwards, as long as nothing is in them. */
async function removeEmpty(folder, upTo) {
  for (let up = folder, n = 0; n < upTo; up = path.dirname(up), n++) if (await fs.promises.rmdir(up).then(() => false, () => true)) return;
}

/** A whole folder on the same drive, or nothing of it. */
async function clone(from, to, timeout) {
  const how = MAC ? ["-c", "-R", "-p"] : ["-a", "--reflink=always"];
  if ((await program("/bin/cp", [...how, "--", from, to], timeout)) === null) await fs.promises.rm(to, { recursive: true, force: true });
}

/** Copies of a project on a branch of their own, made with `git worktree` in the app's folder. */
class Copies {
  constructor({ dir, list, store, viewOf, folderOf }) {
    Object.assign(this, { dir, list, store, viewOf, folderOf });
    this.turn = Promise.resolve();
  }

  /** Those that are there, and those whose drive is away. */
  async read() {
    const copies = (await readJson(this.list)) ?? [];
    const isThere = await Promise.all(copies.map(async (copy) => !!(await lstat(path.join(copy.path, ".git")))));
    const isAway = await Promise.all(copies.map(async (copy, i) => !isThere[i] && !(await lstat(copy.origin))));
    return { there: copies.filter((_, i) => isThere[i]), away: copies.filter((_, i) => isAway[i]) };
  }

  async all() {
    return (await this.read()).there;
  }

  async at(top) {
    return (await this.all()).find((copy) => copy.path === top) ?? null;
  }

  async of(top) {
    return (await this.all()).filter((copy) => copy.origin === top);
  }

  edit(change) {
    const done = this.turn.then(async () => {
      const { there, away } = await this.read();
      await writeJson(this.list, [...change(there), ...away]);
    });
    this.turn = done.catch(() => {});
    return done;
  }

  /** On the drive of the project, because files can only be cloned there. */
  async dirFor(top) {
    if ((await driveOf(top)) === (await driveOf(this.dir))) return this.dir;
    const dir = path.join(await topOfDrive(top), ".tron", "copies");
    const isMade = await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 }).then(() => true, () => false);
    if (isMade && (await canClone(dir))) return dir;
    await removeEmpty(dir, 2);
    return this.dir;
  }

  async freeName(view, branch, dir) {
    const { out } = await view.ask(["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"]);
    const taken = out.toString().split("\n").filter(Boolean);
    const isFree = (name) => !taken.some((other) => other === name || other.startsWith(`${name}/`));
    for (let n = 1; ; n++) {
      const end = n > 1 ? `-copy-${n}` : "-copy";
      const folder = path.join(dir, keyOf(view.place.top), path.basename(view.place.top) + end);
      if (isFree(branch + end) && !(await lstat(folder))) return { branch: branch + end, folder };
    }
  }

  /** `asItIs`: also with what is not committed yet. */
  async make(place, name, asItIs = false) {
    const view = this.viewOf(place);
    await view.prepare();
    const head = await view.head();
    if (!head) throw new GitError("empty");
    if (/^true$/i.test((await view.ask(["config", "--bool", "core.sparseCheckout"], { codes: [0, 1] })).out.toString().trim())) throw new GitError("partial");
    await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const { branch, folder } = await this.freeName(view, (await view.branch()) ?? head.slice(0, 7), await this.dirFor(place.top));
    await fs.promises.mkdir(path.dirname(folder), { recursive: true, mode: 0o700 });
    try {
      await view.ask(["worktree", "add", "--no-checkout", "-b", branch, "--", folder, head], { time: 60_000 });
      const copy = { path: await fs.promises.realpath(folder), origin: place.top, branch, base: head, name, at: Date.now(), brought: {}, placed: {}, along: {} };
      await this.fill(view, copy, head);
      const tracked = new Set(await view.withIndex(async (index) => parts((await view.git(["ls-files", "-z"], { index, limit: 512 * MB })).out)));
      copy.missing = await this.takeAlong(view, copy, tracked);
      await this.takeInstalled(view, copy, tracked);
      if (asItIs) await this.takeUnfinished(view, copy);
      await this.edit((copies) => [...copies, copy]);
      return copy;
    } catch (error) {
      await this.remove(view, folder, branch);
      throw error;
    }
  }

  /** Writes the files with our own settings, so that no program of the repository runs. */
  async fill(view, copy, head) {
    const place = await locate(copy.path);
    const index = { file: path.join(place.gitDir, "index") };
    const inCopy = this.viewOf(place);
    await inCopy.prepare();
    await inCopy.git(["read-tree", head], { index, time: 60_000 });
    await inCopy.git(["checkout-index", "-a", "-u", "-f", "-q"], { index, time: 300_000 });
    // Files that go through a filter, like large ones, are notes in git. The original has them in full.
    const names = parts((await inCopy.git(["ls-files", "-z"], { index, limit: 512 * MB })).out).filter(isSafeName);
    const filtered = await inCopy.filtered(index, names);
    if (!filtered.length) return;
    const changed = new Set(await view.withIndex((original) => view.changed(original)));
    const folder = new Folder(inCopy, this.store, LIMITS);
    await each(filtered, async (name) => {
      const from = path.join(view.place.top, name);
      const to = folder.path(name);
      if (changed.has(name) || !(await lstat(from))?.isFile()) return;
      await fs.promises.rm(to, { force: true });
      await copyFile(from, to);
      copy.placed[name] = (await folder.entry(name, undefined, false))?.stamp;
    });
  }

  /**
   * What is not committed yet goes along as it stands. Both sides begin with it, as if it had been brought here before, so
   * only what comes on top is the work of the copy.
   */
  async takeUnfinished(view, copy) {
    const { top } = view.place;
    const here = new Folder(view, this.store, LIMITS);
    await each((await this.differs(view, copy.base)).keys(), async (name) => {
      const entry = await here.entry(name);
      if (entry && !entry.oid) return void copy.missing.push(name);
      const to = path.join(copy.path, name);
      await fs.promises.rm(to, { force: true });
      if (entry?.mode === "120000") {
        await fs.promises.mkdir(path.dirname(to), { recursive: true });
        await fs.promises.symlink(await fs.promises.readlink(path.join(top, name)), to);
      } else if (entry) await copyFile(path.join(top, name), to);
      copy.brought[name] = { id: "", entry: plain(entry) };
    });
  }

  /** What came on top of the unfinished work that a copy began with. Git only knows what was committed. */
  async onTop(copy, view) {
    const began = Object.entries(copy.brought).filter(([, { id }]) => !id);
    const folder = new Folder(view, this.store, LIMITS);
    const files = [];
    await each(began, async ([name, { entry }]) => {
      const now = await folder.entry(name);
      if (!same(now, entry)) files.push({ name, before: entry, after: now });
    });
    const trees = await Promise.all(["before", "after"].map((side) => this.store.writeTree(files.flatMap((file) => (file[side]?.oid ? [[file.name, file[side]]] : [])))));
    return { names: new Set(began.map(([name]) => name)), diff: async (options) => (files.length ? this.store.diff(...trees, options) : []) };
  }

  /** Takes files along that git does not have: every .env file, and what .worktreeinclude names. Gives what was too much. */
  async takeAlong(view, copy, tracked) {
    const { top } = view.place;
    const missing = [];
    const names = new Set();
    // What somebody has allowed Claude Code in this project. Elsewhere it finds that in the original by itself.
    const allowed = ".claude/settings.local.json";
    if (WINDOWS && !tracked.has(allowed) && isFile(await lstat(path.join(top, allowed)))) names.add(allowed);
    await view.withIndex(async (index) => {
      await each(new Set(["", ...[...tracked].map((name) => name.slice(0, name.lastIndexOf("/") + 1))]), async (folder) => {
        for (const file of await fs.promises.readdir(path.join(top, folder)).catch(() => []))
          if (/^\.env(\.|$)/.test(file) && !tracked.has(folder + file) && isFile(await lstat(path.join(top, folder, file)))) names.add(folder + file);
      });
      const include = path.join(top, ".worktreeinclude");
      if (!(await lstat(include))?.isFile()) return;
      const { out } = await view.git(["ls-files", "-z", "-o", "-i", "--directory", `--exclude-from=${include}`], { index, time: 20_000 });
      for (const name of parts(out)) if (isSafeName(name.replace(/\/$/, ""))) names.add(name);
    });
    const room = { ...ALONG };
    for (const name of [...names].sort()) {
      const found = await this.filesIn(top, name.replace(/\/$/, ""), { ...room });
      if (!found) {
        missing.push(name);
        continue;
      }
      room.files -= found.length;
      for (const { name: file, size } of found) {
        const to = path.join(copy.path, file);
        if (await lstat(to)) continue;
        await copyFile(path.join(top, file), to);
        room.bytes -= size;
      }
    }
    const folder = new Folder(this.viewOf(await locate(copy.path)), this.store, LIMITS);
    for (const name of names) if (/(^|\/)\.env[^/]*$/.test(name)) copy.along[name] = (await folder.entry(name, undefined, false))?.oid;
    return missing;
  }

  /** With what a package manager has installed an agent can run the tests at once. Where it cannot be cloned, it stays behind. */
  async takeInstalled({ place: { top } }, copy, tracked) {
    const until = Date.now() + CLONING_MS;
    const drive = await driveOf(copy.path);
    let isPossible;
    for (const name of tracked) {
      const folder = INSTALLED.get(path.posix.basename(name));
      if (!folder || !isSafeName(name)) continue;
      const place = path.posix.join(path.posix.dirname(name), folder);
      const to = path.join(copy.path, place);
      // It can be a link, and then a change in the copy would change the original.
      const from = await fs.promises.realpath(path.join(top, place)).catch(() => null);
      if (!from || (await lstat(to)) || !(await lstat(from)).isDirectory() || (await driveOf(from)) !== drive) continue;
      isPossible ??= await canClone(path.dirname(copy.path));
      if (!isPossible || Date.now() > until) return;
      await clone(from, to, until - Date.now());
    }
  }

  /** The files below a name, or null when they are more than there is room for. */
  async filesIn(top, name, room) {
    const stat = await lstat(path.join(top, name));
    if (isFile(stat)) return (room.bytes -= stat.size) < 0 || --room.files < 0 ? null : [{ name, size: stat.size }];
    if (!stat?.isDirectory()) return [];
    const files = [];
    for (const inside of await fs.promises.readdir(path.join(top, name))) {
      if (inside === ".git") continue;
      const more = await this.filesIn(top, `${name}/${inside}`, room);
      if (!more) return null;
      files.push(...more);
    }
    return files;
  }

  /** What differs from a commit, by name. */
  async differs(view, base) {
    return view.withIndex(async (index) => {
      await view.include(index, LIMITS.files);
      return new Map((await view.diff(index, base, { renames: false })).map((file) => [file.path, file]));
    });
  }

  async sides(copy) {
    const [there, here] = await Promise.all([locate(copy.path), locate(copy.origin)]);
    if (!there || !here) throw new GitError("gone");
    const [from, to] = [this.viewOf(there), this.viewOf(here)];
    await Promise.all([from.prepare(), to.prepare()]);
    const heads = await Promise.all([from.head(), to.head()]);
    const { out } = await to.ask(["merge-base", ...heads.map((head) => head ?? copy.base)], { codes: [0, 1] });
    const base = out.toString().trim().split("\n")[0] || copy.base;
    const [theirs, ours] = await Promise.all([this.differs(from, base), this.differs(to, base)]);
    return { from, to, base, theirs, ours };
  }

  /** How much is different in a copy since it was made. */
  async size(copy) {
    const place = await locate(copy.path);
    if (!place) return null;
    const view = this.viewOf(place);
    const [all, onTop] = await Promise.all([this.differs(view, copy.base), this.onTop(copy, view)]);
    const files = [...[...all.values()].filter((file) => !onTop.names.has(file.path)), ...(await onTop.diff())];
    return { files: files.length, added: files.reduce((n, file) => n + file.added, 0), removed: files.reduce((n, file) => n + file.removed, 0) };
  }

  /** Works out every file first. Something is only written when all of it can be. */
  async bringBack(copy, id) {
    const { from, to, base, theirs, ours } = await this.sides(copy);
    const there = new Folder(from, this.store, LIMITS);
    const here = this.folderOf(to.place);
    const reader = new Folder(to, this.store, LIMITS);
    return here.inTurn(async () => {
      const steps = [];
      const blocked = [];
      const brought = await this.broughtBy(copy);
      const taken = new Map();
      const names = new Set([...theirs.keys(), ...brought.keys()]);
      // Where git keeps files without CR, line ends say who wrote a file last, and are no part of the work.
      const converted = await to.converted([...names]);
      for (const name of names) {
        const [inCopy, now] = await Promise.all([there.entry(name), reader.entry(name)]);
        const asHere = (entry) => (converted.has(name) ? this.withLineEndOf(now, entry) : entry);
        const wanted = await asHere(inCopy);
        const last = brought.get(name);
        const isNew = theirs.get(name)?.kind === "A";
        const untouched = !ours.has(name) && !(isNew && now);
        // Whatever else is different was changed here, after the copy gave what it had.
        if (same(wanted, now) || (!untouched && last !== undefined && same(inCopy, last))) continue;
        taken.set(name, inCopy);
        if (wanted && !wanted.oid) blocked.push({ name, why: "large" });
        else if (untouched || (last !== undefined && same(now, await asHere(last)))) steps.push({ name, from: now, to: wanted });
        else {
          const before = last === undefined ? await this.contentAt(to, base, name) : last?.oid && (await this.store.read((await asHere(last)).oid));
          const merged = await this.merge(before, now, wanted);
          if (merged) steps.push({ name, from: now, to: merged });
          else blocked.push({ name, why: "changed" });
        }
      }
      if (blocked.length || !steps.length) return { state: blocked.length ? "blocked" : "nothing", names: blocked };
      const unkept = steps.find((step) => step.from && !step.from.oid);
      if (unkept) return { state: "blocked", names: [{ name: unkept.name, why: "large" }] };
      if (here.open.size) await here.advance();
      const record = { id, at: Date.now(), top: here.top, state: "bringing", files: Object.fromEntries(steps.map((step) => [step.name, { before: plain(step.from), after: plain(step.to) }])), left: [] };
      await this.store.saveRequest(record);
      const { left } = await change(reader, this.store, steps, { whole: true });
      if (left.length) {
        await this.takeBack(record, reader);
        return { state: "blocked", names: left };
      }
      record.folders = await reader.foldersOf(record);
      record.state = "done";
      await this.store.saveRequest(record);
      if (here.open.size) await here.advance({ nobody: true });
      for (const [name, entry] of taken) copy.brought[name] = { id, entry: plain(entry) };
      await this.edit((copies) => copies.map((other) => (other.path === copy.path ? { ...other, brought: copy.brought } : other)));
      return { state: "done", names: steps.map(({ name }) => ({ name })) };
    });
  }

  /** Puts everything back when one file could not be written, or when the app was closed half way. */
  async takeBack(record, folder) {
    const steps = Object.entries(record.files).map(([name, { before, after }]) => ({ name, from: after, to: before }));
    await change(folder, this.store, steps, { emptied: (await folder.foldersOf(record)).made });
    await this.store.dropRequest(record.id);
  }

  /** What the copy held when a file was brought last, by name. What was undone since does not count. */
  async broughtBy(copy) {
    const undone = new Map();
    for (const { id } of Object.values(copy.brought)) if (!undone.has(id)) undone.set(id, new Set((await this.store.loadRequest(id))?.undone));
    return new Map(Object.entries(copy.brought).filter(([name, { id }]) => !undone.get(id).has(name)).map(([name, { entry }]) => [name, entry]));
  }

  async contentAt(view, commit, name) {
    const { code, out } = await view.git(["cat-file", "blob", `${commit}:${name}`], { codes: [0, 128] });
    return code ? null : out;
  }

  /** The same text with its lines ended like those of the file here. */
  async withLineEndOf(now, entry) {
    if (!now?.oid || !entry?.oid || now.oid === entry.oid) return entry;
    const [here, content] = await Promise.all([this.store.read(now.oid), this.store.read(entry.oid)]);
    const [end, other] = [lineEndOf(here), lineEndOf(content)];
    if (!end || !other || end === other) return entry;
    const text = withLineEnd(content, end);
    return { ...entry, size: text.length, oid: await this.store.write(text) };
  }

  /** Both sides changed the file. Fine as long as they changed different places. */
  async merge(kept, now, wanted) {
    if (!kept || (now?.mode !== "100644" && now?.mode !== "100755") || wanted?.mode !== now.mode || !now.oid) return null;
    const [ours, theirs] = await Promise.all([this.store.read(now.oid), this.store.read(wanted.oid)]);
    if (!ours || !theirs || [ours, theirs, kept].some((content) => content.includes(0))) return null;
    const before = ours.includes("\r\n") ? withLineEnd(kept, "\r\n") : kept;
    const dir = await fs.promises.mkdtemp(path.join(this.store.dir, "merge-"));
    try {
      const files = ["ours", "before", "theirs"].map((file) => path.join(dir, file));
      await Promise.all([ours, before, theirs].map((content, i) => fs.promises.writeFile(files[i], content, { mode: 0o600 })));
      const { code, out } = await git(["merge-file", "-p", "-q", ...files], { cwd: dir, env: { ...this.store.plain, GIT_DIR: this.store.git }, codes: Array.from({ length: 256 }, (_, i) => i) });
      return code === 0 ? { mode: now.mode, perm: now.perm, size: out.length, oid: await this.store.write(out) } : null;
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  }

  /** Commits that no other branch has, and files whose content is nowhere else. */
  async onlyThere(copy) {
    const { from, to, theirs } = await this.sides(copy);
    const [there, here] = [from, to].map((view) => new Folder(view, this.store, LIMITS));
    const brought = await this.broughtBy(copy);
    const names = [];
    await each(theirs.keys(), async (name) => {
      const [a, b] = await Promise.all([there.entry(name, undefined, false), here.entry(name, undefined, false)]);
      if (!same(a, b) && !(brought.has(name) && same(a, brought.get(name)))) names.push(name);
    });
    for (const [name, oid] of Object.entries(copy.along)) {
      const [a, b] = await Promise.all([there.entry(name, undefined, false), here.entry(name, undefined, false)]);
      if (a && a.oid !== oid && !same(a, b)) names.push(name);
    }
    const { out } = await from.ask(["rev-list", "--count", "HEAD", "--not", `--exclude=${copy.branch}`, "--branches", "--tags", "--remotes"]);
    return { files: names.sort(), commits: +out.toString() };
  }

  async throwAway(copy) {
    const origin = await locate(copy.origin);
    await this.remove(this.viewOf(origin ?? { top: copy.origin }), copy.path, copy.branch);
    await this.edit((copies) => copies.filter((other) => other.path !== copy.path));
  }

  /** It goes by itself then, unless somebody is in it again before that. */
  letGo(copy, until) {
    return this.edit((copies) => copies.map((other) => (other.path === copy.path ? { ...other, until } : other)));
  }

  async tidy(now = Date.now()) {
    for (const copy of await this.all()) if (copy.until < now) await this.throwAway(copy).catch(() => {});
  }

  async remove(view, folder, branch) {
    const real = await fs.promises.realpath(folder).catch(() => folder);
    const homes = [this.dir, path.join(await topOfDrive(real), ".tron", "copies")];
    const isOurs = await Promise.all(homes.map(async (dir) => isInside(await fs.promises.realpath(dir).catch(() => dir), real)));
    if (!isOurs.includes(true)) throw new GitError("failed");
    const place = await locate(folder).catch(() => null);
    const quietly = (args) => view.ask(args, { time: 60_000 }).catch(() => {});
    await quietly(["worktree", "remove", "--force", "--force", "--", folder]);
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await removeEmpty(path.dirname(folder), 3);
    // Git refuses when there are submodules in it. What it knows about this copy, and only that, goes too.
    if (place && path.dirname(place.gitDir) === path.join(view.place.common, "worktrees")) await fs.promises.rm(place.gitDir, { recursive: true, force: true });
    await quietly(["branch", "-D", "--", branch]);
  }
}

module.exports = { Copies, topOfDrive, canClone };
