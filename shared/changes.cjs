const os = require("os");
const path = require("path");
const { fs, plainEnv, locate, readSettings, isSafeName, isInside, lstat, GitError, MB } = require("./git.cjs");
const { View, TOO_LARGE } = require("./changesView.cjs");
const { Store, isId, HOUR } = require("./changesStore.cjs");
const { Folder } = require("./changesFolder.cjs");
const { change } = require("./changesUndo.cjs");
const { Copies } = require("./changesCopies.cjs");

const MINUTE = 60_000;
const KEPT_COPY_MS = 7 * 24 * HOUR;
/** New files past this are not compared one by one. */
const NEW_FILES = 3000;
/** What is sent at once. The other files come when somebody opens them. */
const LINES = 30_000;
const SIZE = 4 * MB;
const LINES_OF_ONE = 100_000;

/** The home folder, what is above it, and whole disks. */
function isTooWide(top, home) {
  return top === home || isInside(top, home) || top === path.parse(top).root || /^(\/Volumes\/[^/]+|\/mnt\/[a-z]|(\/run)?\/media\/[^/]+(\/[^/]+)?)$/.test(top);
}

function isRunning(pid) {
  try {
    return !!process.kill(pid, 0);
  } catch (error) {
    return error.code === "EPERM";
  }
}

const sum = (files) => ({ files: files.length, added: files.reduce((n, file) => n + file.added, 0), removed: files.reduce((n, file) => n + file.removed, 0) });

/** Without links in its folder, which whoever named the file may have come through. The file itself can be gone. */
function realPath(file) {
  try {
    return path.join(fs.realpathSync.native(path.dirname(file)), path.basename(file));
  } catch {
    return file;
  }
}

/** Reads what changed in a folder, remembers what every request did, and keeps copies of projects. */
class Changes {
  constructor({ dir, copies, home = os.homedir(), limits, keptFor, room, patience = 3000 }) {
    this.dir = dir;
    this.home = home;
    this.patience = patience;
    this.limits = limits;
    // Git writes here while it looks, so every process has a place of its own.
    this.viewsDir = path.join(dir, "views", String(process.pid));
    this.plain = plainEnv(path.join(dir, "home"));
    this.store = new Store(dir, this.plain, { keptFor, room });
    this.views = new Map();
    this.folders = new Map();
    this.where = new Map();
    this.owners = new Map();
    this.looks = new Map();
    this.slow = new Map();
    this.copies = new Copies({ dir: copies, list: path.join(dir, "copies.json"), store: this.store, viewOf: (place) => this.viewOf(place), folderOf: (place) => this.folderOf(place) });
  }

  ready() {
    return (this.opened ??= this.open());
  }

  async open() {
    for (const pid of await fs.promises.readdir(path.dirname(this.viewsDir)).catch(() => []))
      if (+pid === process.pid || !isRunning(+pid)) await fs.promises.rm(path.join(this.dir, "views", pid), { recursive: true, force: true });
    await fs.promises.mkdir(path.join(this.dir, "home"), { recursive: true, mode: 0o700 });
    await this.store.open();
    this.home = await fs.promises.realpath(this.home).catch(() => this.home);
    for (const record of await this.store.allRequests()) {
      if (record.state === "open") {
        // The app was closed while this one was at work. What it did up to its last step is known.
        if (!Object.keys(record.files).length && !record.left.length && !record.repositories?.length) await this.store.dropRequest(record.id);
        else await this.store.saveRequest({ ...record, state: "done", cut: true, folders: await new Folder(this.viewOf({ top: record.top }), this.store).foldersOf(record) });
      } else if (record.state === "bringing") {
        const place = await this.placeOf(record.top);
        if (place) await this.copies.takeBack(record, await this.folder(place));
      }
    }
    const tidy = () => this.tidy().catch(() => {});
    this.timers = [setTimeout(tidy, MINUTE), setInterval(tidy, 6 * HOUR)];
    for (const timer of this.timers) timer.unref();
  }

  async tidy(now) {
    await this.copies.tidy(now);
    // What a copy began with or gave back is what both sides are compared with later.
    const shared = (await this.copies.all()).flatMap(({ brought }) => Object.values(brought).flatMap(({ entry }) => entry?.oid ?? []));
    return this.store.tidy(() => [...shared, ...[...this.folders.values()].flatMap((folder) => folder.inUse())], now);
  }

  /** What the person set for all their projects: how line ends are written, what git ignores and which filters there are. */
  async person() {
    if (this.own && Date.now() - this.own.at < 5 * MINUTE) return this.own.settings;
    const { GIT_CONFIG_NOSYSTEM: _system, GIT_CONFIG_GLOBAL: _global, ...env } = this.plain;
    const xdg = process.env.XDG_CONFIG_HOME || path.join(this.home, ".config");
    const settings = await readSettings(
      ["--includes", "--get-regexp", "^(core\\.(autocrlf|eol|excludesfile|attributesfile)|filter\\..*\\.(clean|process))$"],
      { ...env, HOME: this.home, XDG_CONFIG_HOME: xdg, GIT_DIR: this.store.git },
      this.store.git,
    ).catch(() => new Map());
    if (!settings.has("core.excludesfile")) settings.set("core.excludesfile", path.join(xdg, "git", "ignore"));
    if (!settings.has("core.attributesfile")) settings.set("core.attributesfile", path.join(xdg, "git", "attributes"));
    settings.home = this.home;
    this.own = { at: Date.now(), settings };
    return settings;
  }

  /** The repository a folder is in, or the folder itself. */
  async placeOf(folder) {
    try {
      return (await locate(folder)) ?? { top: await fs.promises.realpath(folder), gitDir: null, common: null };
    } catch {
      return null;
    }
  }

  viewOf(place) {
    const known = this.views.get(place.top);
    if (known && known.place.gitDir === place.gitDir) return known;
    const view = new View(this.viewsDir, place, { plain: this.plain, person: () => this.person() });
    this.views.set(place.top, view);
    return view;
  }

  folderOf(place) {
    const known = this.folders.get(place.top);
    if (known && (known.open.size || known.view === this.viewOf(place))) return known;
    const folder = new Folder(this.viewOf(place), this.store, this.limits);
    this.folders.set(place.top, folder);
    return folder;
  }

  async view(place) {
    const view = this.viewOf(place);
    view.placed = (await this.copies.at(place.top))?.placed ?? {};
    return view;
  }

  async folder(place) {
    await (await this.view(place)).prepare();
    return this.folderOf(place);
  }

  /** Runs one look at a time. Whoever asks while it runs gets the next one, which has seen everything. */
  latest(key, look) {
    const running = this.looks.get(key);
    if (running) return (running.next ??= running.done.then(() => this.latest(key, look)));
    const result = look();
    const done = result.then(() => {}, () => {}).then(() => this.looks.delete(key));
    this.looks.set(key, { done });
    return result;
  }

  /** A folder that took too long is left alone for a while. */
  isSlow(top) {
    return (this.slow.get(top) ?? 0) > Date.now();
  }

  noteSlow(top, error) {
    if (error.why === "slow" || error.why === "big") this.slow.set(top, Date.now() + 10 * MINUTE);
  }

  /** Branch and numbers for the head of a terminal, or null outside of a repository. */
  async summary(cwd) {
    const asked = Date.now();
    await this.ready();
    const place = await locate(cwd).catch(() => null);
    if (!place) return null;
    const { top } = place;
    return this.latest(top, async () => {
      const view = await this.view(place);
      const [branch, copy] = await Promise.all([view.branch(), this.copies.at(top)]);
      // Somebody is in it again. What was asked before it was let go does not count, and can come in late.
      if (copy?.until - KEPT_COPY_MS < asked) await this.copies.letGo(copy);
      const about = { top, branch, files: 0, added: 0, removed: 0, ...(copy && { copy: { name: copy.name, origin: copy.origin } }) };
      if (isTooWide(top, this.home) || this.isSlow(top)) return { ...about, unread: true };
      try {
        return { ...about, ...sum((await this.compare(view, "commit")).files) };
      } catch (error) {
        this.noteSlow(top, error);
        return { ...about, unread: true };
      }
    });
  }

  compare(view, against, names, withLines) {
    return view.withIndex(async (index) => {
      const include = view.include(index, NEW_FILES).then(
        () => false,
        (error) => {
          if (error.why !== "big") throw error;
          return true;
        },
      );
      const [more, head, main, copy] = await Promise.all([include, view.head(), withLines ? view.main() : null, against === "copy" ? this.copies.at(view.place.top) : null]);
      const base = against === "main" ? main?.base : against === "copy" ? copy?.base : (head ?? view.noTree);
      if (!base) throw new GitError("gone");
      const diff = (options) => view.diff(index, base, options);
      return { files: withLines ? await withContents(diff, names) : await diff(), ...(more && { more }), ...(main && { main: main.name }) };
    });
  }

  /** Files with their lines: since the last commit, against the main branch, since a copy was made, or of one request. */
  async read(cwd, { against = "commit", id, names } = {}) {
    await this.ready();
    if (against === "request") {
      const record = await this.store.loadRequest(id);
      if (!record) throw new GitError("gone");
      const [before, after] = await this.trees(record);
      const files = await withContents((options) => this.store.diff(before, after, options), names);
      const large = names ? [] : withoutContent(record).map((name) => ({ path: name, kind: "M", added: 0, removed: 0, large: true, hunks: [] }));
      return { ...sum([...files, ...large]), files: [...files, ...large] };
    }
    const place = await locate(cwd);
    if (!place || isTooWide(place.top, this.home)) throw new GitError("gone");
    const view = await this.view(place);
    const read = await this.compare(view, against, names, true);
    if (against === "copy") {
      const onTop = await this.copies.onTop(await this.copies.at(place.top), view);
      read.files = [...read.files.filter((file) => !onTop.names.has(file.path)), ...(await withContents(onTop.diff, names))].sort((a, b) => (a.path < b.path ? -1 : 1));
    }
    return { ...sum(read.files), ...read };
  }

  /** Lines that did not change, for the gaps between those that did. */
  async lines(cwd, { path: name, start, count, against, id }) {
    await this.ready();
    if (!isSafeName(name)) throw new GitError("gone");
    let content;
    if (against === "request") content = await this.store.read((await this.store.loadRequest(id))?.files[name]?.after?.oid ?? "");
    else {
      const folder = await this.folder(await this.placeOf(cwd));
      folder.inside = null;
      const stat = (await folder.leadsInside(name)) && (await lstat(folder.path(name)));
      if (stat && stat.isFile() && stat.size <= TOO_LARGE) content = await fs.promises.readFile(folder.path(name));
    }
    if (!content) throw new GitError("gone");
    return content.toString("utf8").split(/\r?\n/).slice(start - 1, start - 1 + Math.min(count, LINES)).map((line) => (line.length > 1000 ? `${line.slice(0, 1000)}…` : line));
  }

  /** Before a request does anything: remembers what is in the folder. False when that is not possible here, or would take too long. */
  async begin(id, cwd, owner) {
    await this.ready();
    const place = isId(id) && !this.where.has(id) && (await this.placeOf(cwd));
    if (!place || isTooWide(place.top, this.home) || this.isSlow(place.top)) return false;
    const folder = await this.folder(place).catch(() => null);
    if (!folder) return false;
    this.where.set(id, folder);
    this.owners.set(id, owner);
    const begun = folder.begin(id).then(
      () => true,
      (error) => {
        this.leave(id);
        this.noteSlow(place.top, error);
        return false;
      },
    );
    const late = Symbol("late");
    const first = await Promise.race([begun, new Promise((resolve) => setTimeout(resolve, this.patience, late).unref())]);
    if (first !== late) return first;
    // It goes on by itself, so that the files are known the next time.
    void begun.then((ok) => ok && this.forget(id));
    return false;
  }

  async start(id) {
    await this.where.get(id)?.start(id).catch(() => {});
  }

  /** After a step. `files` are paths it says it wrote. */
  async step(id, files = [], goesOn = false) {
    const folder = this.where.get(id);
    if (!folder) return;
    // At once, or the end of the request could overtake its last step.
    const names = files.map((file) => path.relative(folder.top, realPath(path.resolve(folder.top, file))).split(path.sep).join("/")).filter(isSafeName);
    await folder.step(id, names, goesOn).catch(() => {});
  }

  /** The page behind these requests is gone. It may come back and go on. */
  async away(owner) {
    await Promise.all([...this.owners].filter(([, other]) => other === owner).map(([id]) => this.where.get(id)?.pause(id)));
  }

  leave(id) {
    const folder = this.where.get(id);
    this.where.delete(id);
    this.owners.delete(id);
    return folder;
  }

  async forget(id) {
    await this.leave(id)?.forget(id);
  }

  async end(id) {
    await this.ready();
    const folder = this.leave(id);
    if (!folder) return this.request(id);
    const record = await folder.end(id);
    return record && this.row(record);
  }

  /** The line under an answer. Whoever asks for it has seen the request end, even when nobody was there to say so. */
  async request(id) {
    await this.ready();
    if (this.where.has(id)) return this.end(id);
    const record = await this.store.loadRequest(id);
    return record && record.state !== "open" ? this.row(record) : null;
  }

  trees({ files }) {
    const both = Object.entries(files).filter(([, { before, after }]) => (!before || before.oid) && (!after || after.oid));
    return Promise.all(["before", "after"].map((side) => this.store.writeTree(both.filter(([, file]) => file[side]).map(([name, file]) => [name, file[side]]))));
  }

  /** What the line under an answer says. */
  async row(record) {
    if (!record.shown) {
      const files = await this.store.diff(...(await this.trees(record)));
      record.shown = [...files.map(({ path: name, from, added, removed }) => ({ path: name, from, added, removed })), ...withoutContent(record).map((name) => ({ path: name, added: 0, removed: 0 }))];
      await this.store.saveRequest(record);
    }
    const { id, state, left, cut, shown, undone = [] } = record;
    const back = new Set(undone);
    return {
      id,
      state,
      ...sum(shown),
      ...(cut && { cut }),
      ...(state === "undone" && { back: shown.filter(({ path: name, from }) => back.has(name) && (!from || back.has(from))).length }),
      left: [...left.map((name) => ({ name, why: "shared" })), ...(record.repositories ?? []).map((name) => ({ name, why: "repository" }))],
    };
  }

  undo(id) {
    return this.turn(id, true);
  }

  redo(id) {
    return this.turn(id, false);
  }

  async turn(id, back) {
    await this.ready();
    const top = (await this.store.loadRequest(id))?.top;
    const place = top && (await this.placeOf(top));
    if (place?.top !== top) throw new GitError("gone");
    const folder = await this.folder(place);
    return folder.inTurn(async () => {
      const record = await this.store.loadRequest(id);
      const steps = Object.entries(record.files)
        .filter(([name]) => back || record.undone?.includes(name))
        .map(([name, { before, after }]) => (back ? { name, from: after, to: before } : { name, from: before, to: after }));
      if (folder.open.size) await folder.advance().catch(() => {});
      const { done, left } = await change(folder, this.store, steps, { emptied: record.folders?.[back ? "made" : "gone"] });
      if (folder.open.size) await folder.advance({ nobody: true }).catch(() => {});
      record.undone = back ? done : record.undone.filter((name) => !done.includes(name));
      record.state = record.undone.length ? "undone" : "done";
      await this.store.saveRequest(record);
      const row = await this.row(record);
      return { ...row, left: [...left, ...(back ? row.left : [])] };
    });
  }

  async copiesOf(cwd) {
    await this.ready();
    const place = await locate(cwd);
    if (!place) return [];
    return Promise.all((await this.copies.of(place.top)).map(async ({ path: top, name, branch, ...copy }) => ({ path: top, name, branch, ...(await this.copies.size({ path: top, ...copy }).catch(() => null)) })));
  }

  async makeCopy(cwd, name, asItIs) {
    await this.ready();
    const place = await locate(cwd);
    if (!place || isTooWide(place.top, this.home)) throw new GitError("gone");
    const { path: top, branch, missing, name: called } = await this.copies.make(place, name, asItIs);
    return { path: top, branch, missing, name: called };
  }

  async copyAt(cwd) {
    await this.ready();
    const place = await locate(cwd);
    const copy = place && (await this.copies.at(place.top));
    if (!copy) throw new GitError("gone");
    await this.view(place);
    return copy;
  }

  async bringBack(cwd, id) {
    const copy = await this.copyAt(cwd);
    if (!isId(id)) throw new GitError("failed");
    const { state, names } = await this.copies.bringBack(copy, id);
    return { state, names, ...(state === "done" && { row: await this.request(id) }) };
  }

  /** Files that would be lost with a copy. */
  async onlyThere(cwd) {
    return this.copies.onlyThere(await this.copyAt(cwd));
  }

  async copyNamed(named) {
    await this.ready();
    const copy = (await this.copies.all()).find((one) => one.path === named);
    if (!copy) throw new GitError("gone");
    return copy;
  }

  /** From the copy, or by its path from another session: on Windows a folder cannot go while a shell stands in it. */
  async throwAway(cwd, named) {
    await this.copies.throwAway(named ? await this.copyNamed(named) : await this.copyAt(cwd));
  }

  /** Nobody wants this copy any more, but a wrong press costs nothing: it stays for a week. */
  async letGo(named) {
    await this.copies.letGo(await this.copyNamed(named), Date.now() + KEPT_COPY_MS);
  }

  get isBusy() {
    return this.where.size > 0;
  }

  /** Before the app goes: notes what every open request has done so far. */
  async close() {
    for (const timer of this.timers ?? []) clearTimeout(timer);
    await Promise.all([...this.where].map(([id, folder]) => folder.pause(id)));
  }

  /** Answers a page. `cwd` finds the folder of its session: a page never names one itself. */
  async answer({ call, ...data }, cwd, owner) {
    try {
      if (!Object.hasOwn(CALLS, call)) throw new GitError("failed");
      return { value: await CALLS[call](this, data, cwd, owner) };
    } catch (error) {
      return { why: error instanceof GitError ? error.why : "failed" };
    }
  }
}

const listOf = (value, isRight) => (Array.isArray(value) ? value.filter(isRight).slice(0, 5000) : undefined);
const text = (value) => typeof value === "string";
async function here(cwd) {
  const folder = await cwd();
  if (!folder) throw new GitError("gone");
  return folder;
}

const CALLS = {
  summary: async (changes, _, cwd) => {
    const folder = await cwd();
    return folder ? changes.summary(folder) : null;
  },
  read: async (changes, { against, id, names }, cwd) => changes.read(against === "request" ? null : await here(cwd), { against, id, names: listOf(names, isSafeName) }),
  lines: async (changes, { path: name, start, count, against, id }, cwd) => changes.lines(against === "request" ? null : await here(cwd), { path: String(name), start: +start || 1, count: +count || 0, against, id }),
  begin: async (changes, { id }, cwd, owner) => changes.begin(id, await here(cwd), owner),
  start: (changes, { id }) => changes.start(id),
  step: (changes, { id, files, goesOn }) => changes.step(id, listOf(files, text), goesOn === true),
  end: (changes, { id }) => changes.end(id),
  forget: (changes, { id }) => changes.forget(id),
  request: (changes, { id }) => changes.request(id),
  undo: (changes, { id }) => changes.undo(id),
  redo: (changes, { id }) => changes.redo(id),
  copies: async (changes, _, cwd) => changes.copiesOf(await here(cwd)),
  makeCopy: async (changes, { name, asItIs }, cwd) => changes.makeCopy(await here(cwd), String(name).slice(0, 200), asItIs === true),
  bringBack: async (changes, { id }, cwd) => changes.bringBack(await here(cwd), id),
  onlyThere: async (changes, _, cwd) => changes.onlyThere(await here(cwd)),
  throwAway: async (changes, { path: named }, cwd) => changes.throwAway(await here(cwd), text(named) ? named : undefined),
  letGo: (changes, { path: named }) => changes.letGo(named),
};

const withoutContent = ({ files }) => Object.entries(files).filter(([, { before, after }]) => (before && !before.oid) || (after && !after.oid)).map(([name]) => name);

/** Files with the lines of as many of them as fit. Those without `hunks` can be asked for one by one. */
async function withContents(diff, names) {
  const room = names ? { lines: LINES_OF_ONE, size: Infinity, one: LINES_OF_ONE } : { lines: LINES, size: SIZE, one: LINES / 3 };
  const fits = (file, size) => {
    const lines = file.added + file.removed;
    if (lines > room.one || lines > room.lines || size > room.size) return false;
    room.lines -= lines;
    room.size -= size;
    return true;
  };
  const all = await diff({ names, patch: true, limit: 2 * SIZE }).catch((error) => {
    if (error.why === "big") return null;
    throw error;
  });
  if (all) {
    for (const file of all) if (!fits(file, file.hunks.reduce((n, { lines }) => n + lines.reduce((m, line) => m + line.length, 0), 0))) file.hunks = null;
    return all;
  }
  const files = await diff({ names });
  let length = 0;
  const wanted = files
    .filter((file) => !file.binary && fits(file, 0))
    .flatMap((file) => (file.from ? [file.from, file.path] : [file.path]))
    .filter((name) => (length += name.length) < 20_000);
  const read = wanted.length ? await diff({ names: wanted, patch: true, limit: 2 * SIZE }).catch(() => []) : [];
  const lines = new Map(read.map((file) => [file.path, file.hunks]));
  return files.map((file) => ({ ...file, hunks: file.binary ? [] : (lines.get(file.path) ?? null) }));
}

module.exports = { Changes, GitError };
