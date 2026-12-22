const path = require("path");
const crypto = require("crypto");
const { fs, isSafeName, lstat, GitError, MB } = require("./git.cjs");
const { keyOf, stampOf } = require("./changesView.cjs");

const LIMITS = { files: 20_000, bytes: 200 * MB, file: 20 * MB };

/** Some file systems only note the second something changed, or every other one. */
const SETTLED = 2500;

/** Linux and Windows give a new folder the time of their last tick. */
const TICK = 16;

/** Whether two looks at a file saw the same thing. Where its content was not kept, only the same time and size will do. */
const same = (a, b) => a === b || (!!a && !!b && a.mode === b.mode && (a.oid && b.oid ? a.oid === b.oid : !!a.stamp && a.stamp === b.stamp));

async function each(list, work, atOnce = 16) {
  const rest = [...list].values();
  let failed = false;
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (const item of rest) {
        if (failed) return;
        try {
          await work(item);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }),
  );
}

/** Whether one of these names stands for this file. A folder ends with a slash. */
function covers(hidden, name) {
  if (hidden.has(name)) return true;
  for (let at = name.indexOf("/"); at > 0; at = name.indexOf("/", at + 1)) if (hidden.has(name.slice(0, at + 1))) return true;
  return false;
}

/** Names that are one file on a disk that does not tell upper from lower case: after a rename both are still found. */
function twinsIn(names) {
  const groups = new Map();
  for (const name of names) {
    const key = name.normalize("NFC").toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), name]);
  }
  return new Map([...groups.values()].filter((group) => group.length > 1).flatMap((group) => group.map((name) => [name, group])));
}

/** What stood on the disk, worked out from what git keeps. Only right when the size fits. */
function asOnDisk(content, size) {
  if (content.length === size) return content;
  const windows = Buffer.from(content.toString("latin1").replace(/\r?\n/g, "\r\n"), "latin1");
  return windows.length === size ? windows : null;
}

/** Who changed a file between two looks: the one that says so, the only one there, or the only one that was doing something. */
function ownerOf(name, requests, claims, blurred) {
  const said = requests.filter((request) => claims.get(request)?.has(name));
  if (said.length) return said.length === 1 ? said[0] : null;
  if (blurred) return null;
  if (requests.length === 1) return requests[0].away ? null : requests[0];
  const busy = requests.filter((request) => request.busy && !request.away);
  return busy.length === 1 ? busy[0] : null;
}

/** Notes what happened between two looks for every request that was at work. */
function account(changes, requests, claims, { nobody, blurred }) {
  for (const { name, before, after, hidden } of changes) {
    if (hidden) {
      // Made and ignored within one request, like what a build leaves behind.
      for (const { files } of requests) if (files.has(name) && !files.get(name).before) files.delete(name);
      if (!before || same(before, after)) continue;
    }
    const owner = nobody ? null : ownerOf(name, requests, claims, blurred);
    for (const request of requests) {
      const mine = request.files.get(name);
      if (request !== owner) {
        if (mine) mine.foreign = true;
        if (!owner && (blurred || (!nobody && !request.away))) request.unclear.add(name);
        continue;
      }
      // It was there all along and git did not show it.
      if (!mine && !before && covers(request.hidden, name)) continue;
      if (!mine) request.files.set(name, { before, after });
      else {
        mine.after = after;
        mine.mixed ||= !!mine.foreign;
      }
    }
  }
}

/** One folder that requests work in. Looks at it follow each other, so everything has its place in time. */
class Folder {
  constructor(view, store, limits = {}) {
    this.view = view;
    this.store = store;
    this.limits = { ...LIMITS, ...limits };
    this.top = view.place.top;
    this.key = keyOf(this.top);
    this.open = new Map();
    this.last = null;
    /** Somebody began or stopped since the last look without a look in between, so nobody can tell who did what. */
    this.blurred = false;
    this.seen = null;
    this.turn = Promise.resolve();
    this.queued = null;
  }

  inTurn(work) {
    const done = this.turn.then(work);
    this.turn = done.catch(() => {});
    return done;
  }

  path(name) {
    return path.join(this.top, ...name.split("/"));
  }

  /** Whether the way to a file leads through real folders only. Behind a link it is a file of somebody else. */
  async leadsInside(name, going) {
    const steps = name.split("/").slice(0, -1);
    for (let i = 1; i <= steps.length; i++) {
      const up = steps.slice(0, i).join("/");
      if (this.inside?.has(up)) continue;
      const stat = await lstat(this.path(up));
      if (!stat || going?.has(up)) return true;
      if (!stat.isDirectory()) return false;
      this.inside?.add(up);
    }
    return true;
  }

  /** What a file holds now, or null. The content goes into our store unless it is too large. */
  async entry(name, room = { bytes: Infinity }, keep = true) {
    const file = this.path(name);
    let entry = null;
    for (let i = 0; i < 3; i++) {
      const stat = await lstat(file, { bigint: true });
      if (!stat || stat.isDirectory() || !(await this.leadsInside(name))) return null;
      const stamp = stampOf(stat);
      const known = this.seen?.get(name);
      if (known?.settled && known.stamp === stamp && (known.oid || !keep)) return known;
      const link = stat.isSymbolicLink();
      const perm = Number(stat.mode) & 0o777;
      const size = Number(stat.size);
      entry = { mode: link ? "120000" : this.view.executables && perm & 0o100 ? "100755" : "100644", perm, size, stamp };
      if (!link && (!stat.isFile() || size > this.limits.file || size > room.bytes)) return entry;
      room.bytes -= size;
      const content = await (link ? fs.promises.readlink(file, "buffer") : fs.promises.readFile(file)).catch(() => null);
      if (!content) return (await lstat(file)) ? entry : null;
      entry.oid = keep ? await this.store.write(content) : crypto.createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
      entry.settled = Date.now() - Number(stat.ctimeMs) > SETTLED;
      const now = await lstat(file, { bigint: true });
      if (now?.mtimeNs !== stat.mtimeNs || now.ctimeNs !== stat.ctimeNs || now.size !== stat.size) continue;
      this.seen?.set(name, entry);
      return entry;
    }
    // Something writes to it all the time.
    return { ...entry, settled: false };
  }

  /** A scanner or git itself may hold a file for a moment. */
  async look(withHidden) {
    try {
      return await this.lookOnce(withHidden);
    } catch (error) {
      if (["slow", "big", "missing"].includes(error.why)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 80));
      return this.lookOnce(withHidden);
    }
  }

  async lookOnce(withHidden) {
    const { view, limits } = this;
    this.seen ??= new Map(Object.entries((await this.store.loadFolder(this.key))?.files ?? {}));
    this.inside = new Set();
    const index = await view.takeIndex();
    try {
      const [changed, others, hidden] = await Promise.all([view.changed(index), view.others(index, limits.files), withHidden ? view.hidden(index) : []]);
      const listed = new Set([...changed, ...others.filter(isSafeName)]);
      const files = new Map();
      const room = { bytes: limits.bytes };
      let size = 0;
      await each(listed, async (name) => {
        const entry = await this.entry(name, room);
        files.set(name, entry);
        size += entry?.size ?? 0;
        if (!view.place.gitDir && size > limits.bytes) throw new GitError("big");
      });
      const repositories = others.filter((name) => name.endsWith("/"));
      return { index, listed, files, repositories, hidden: new Set([...hidden, ...repositories]) };
    } catch (error) {
      await view.drop(index);
      throw error;
    }
  }

  /** What files held that git called unchanged. */
  async originals(index, names, now) {
    const { view, limits } = this;
    const found = new Map();
    const wanted = [];
    for (const [name, { mode, id, size }] of await view.known(index, names)) {
      const entry = { mode: view.executables || mode === "120000" ? mode : "100644", size };
      const seen = now.get(name);
      if (seen?.oid === id) found.set(name, { ...entry, oid: id });
      else if (size > limits.file) found.set(name, { ...entry, lost: true });
      else wanted.push({ name, id, entry });
    }
    while (wanted.length) {
      let size = 0;
      const some = [];
      while (wanted.length && some.length < 1000 && size < 64 * MB) size += some[some.push(wanted.pop()) - 1].entry.size;
      const contents = await view.contents([...new Set(some.map(({ id }) => id))]);
      await each(some, async ({ name, id, entry }) => {
        const kept = contents.get(id);
        const content = kept && (asOnDisk(kept, entry.size) ?? (await this.fromLfs(kept, entry.size)));
        found.set(name, content ? { ...entry, oid: await this.store.write(content) } : { ...entry, lost: true });
      });
    }
    return found;
  }

  /** Large files that git only keeps a note about lie next to its store. */
  async fromLfs(note, size) {
    const id = /^version https:\/\/git-lfs[^\n]*\n(?:[^\n]*\n)*?oid sha256:([0-9a-f]{64})\n/.exec(note.toString("latin1", 0, 1024))?.[1];
    if (!id) return null;
    const file = path.join(this.view.place.common, "lfs", "objects", id.slice(0, 2), id.slice(2, 4), id);
    if ((await lstat(file))?.size !== size) return null;
    const content = await fs.promises.readFile(file);
    return crypto.createHash("sha256").update(content).digest("hex") === id ? content : null;
  }

  /** What is different between two looks, with what each file held before and after. */
  async compare(last, next) {
    const { view } = this;
    const names = new Set([...last.files.keys(), ...next.files.keys()]);
    if (last.index.stamp !== next.index.stamp) {
      const [was, is] = await Promise.all([view.known(last.index), view.known(next.index)]);
      for (const name of new Set([...was.keys(), ...is.keys()])) {
        const [a, b] = [was.get(name), is.get(name)];
        if (a?.id !== b?.id || a?.mode !== b?.mode) names.add(name);
      }
    }
    const room = { bytes: this.limits.bytes };
    await each(names, async (name) => {
      if (!next.files.has(name)) next.files.set(name, await this.entry(name, room));
    });
    const list = [...names];
    const [originals, tracked] = await Promise.all([
      this.originals(last.index, list.filter((name) => !last.files.has(name)), next.files),
      view.known(next.index, list.filter((name) => !next.listed.has(name) && next.files.get(name))),
    ]);
    const twins = view.ignoresCase ? twinsIn(list) : new Map();
    const heldBefore = (name) => (last.files.has(name) ? last.files.get(name) : originals.get(name)) ?? null;
    return list
      .filter((name) => heldBefore(name) || !twins.get(name)?.some(heldBefore))
      .map((name) => ({
        name,
        before: heldBefore(name),
        after: next.files.get(name) ?? null,
        hidden: !next.listed.has(name) && !!next.files.get(name) && !tracked.has(name),
      }))
      .filter(({ name, before, after, hidden }) => !same(before, after) || (hidden && last.listed.has(name)));
  }

  /**
   * Looks again and gives every request its part of what happened since the last look.
   * `within`: nobody begins or stops here, so without this look the next one can still tell.
   */
  async advance({ withHidden = false, nobody = false, within = false } = {}) {
    const requests = [...this.open.values()];
    const claims = new Map(requests.map((request) => [request, request.claims]));
    for (const request of requests) request.claims = new Set();
    const { last, blurred } = this;
    let next;
    try {
      next = await this.look(withHidden);
      if (last && requests.length) account(await this.compare(last, next), requests, claims, { nobody, blurred });
    } catch (error) {
      for (const [request, names] of claims) for (const name of names) request.claims.add(name);
      this.blurred ||= !within;
      await this.view.drop(next?.index);
      throw error;
    }
    this.last = next;
    this.blurred = false;
    await this.view.drop(last?.index);
    return next;
  }

  begin(id) {
    return this.inTurn(async () => {
      const { hidden } = await this.advance({ withHidden: true });
      this.open.set(id, { id, at: Date.now(), hidden, files: new Map(), unclear: new Set(), claims: new Set(), busy: false, away: false });
    }).catch(async (error) => {
      await this.rest();
      throw error;
    });
  }

  /** A step begins. With two requests in one folder this tells who did what. */
  start(id) {
    const request = this.open.get(id);
    if (!request) return Promise.resolve();
    return this.inTurn(async () => {
      if (this.open.size > 1 || request.away) await this.advance().catch(() => {});
      Object.assign(request, { busy: true, away: false });
    });
  }

  /** A step is over. `names` are the files it says it changed. `goesOn` when the next one may have begun. */
  step(id, names = [], goesOn = false) {
    const request = this.open.get(id);
    if (!request) return Promise.resolve();
    for (const name of names) request.claims.add(name);
    const alone = this.open.size === 1;
    if (alone && this.queued) return this.queued;
    const done = this.inTurn(async () => {
      this.queued = null;
      await this.advance({ within: this.open.size === 1 && !request.away }).catch(() => {});
      Object.assign(request, { busy: goesOn, away: false });
      await this.save(request);
    });
    if (alone) this.queued = done;
    return done;
  }

  /** Whoever asked is gone for now. What happens until it is back is not its work. */
  pause(id) {
    const request = this.open.get(id);
    if (!request || request.away) return Promise.resolve();
    return this.inTurn(async () => {
      await this.advance().catch(() => {});
      request.away = true;
      await this.save(request);
    }).catch(() => {});
  }

  async save(request) {
    if (this.open.has(request.id)) await this.store.saveRequest(this.record(request, "open"));
  }

  /** The request is over. Gives its record, or null when it changed nothing. */
  end(id) {
    return this.inTurn(async () => {
      const request = this.open.get(id);
      if (!request) return null;
      let cut = false;
      await this.advance().catch(() => {
        cut = true;
      });
      this.open.delete(id);
      const record = { ...this.record(request, "done"), ...(cut && { cut }) };
      if (!Object.keys(record.files).length && !record.left.length && !record.repositories.length) {
        await this.store.dropRequest(id);
        return null;
      }
      record.folders = await this.foldersOf(record);
      await this.store.saveRequest(record);
      return record;
    }).finally(() => this.rest());
  }

  forget(id) {
    return this.inTurn(async () => {
      this.open.delete(id);
      await this.store.dropRequest(id);
    }).finally(() => this.rest());
  }

  /** Between requests only what is known about the files is kept, so that the next first look is as quick as any other. */
  rest() {
    return this.inTurn(async () => {
      if (this.open.size || !this.seen) return;
      const { last, seen } = this;
      this.last = null;
      this.seen = null;
      if (!last) return;
      await this.view.drop(last.index);
      await this.store.saveFolder(this.key, { at: Date.now(), top: this.top, files: Object.fromEntries([...seen].filter(([name]) => last.listed.has(name))) });
    });
  }

  /** Contents that must stay in the store for as long as requests are at work here. */
  inUse() {
    const entries = [...(this.seen?.values() ?? []), ...(this.last?.files.values() ?? [])];
    for (const { files } of this.open.values()) for (const { before, after } of files.values()) entries.push(before, after);
    return entries.flatMap((entry) => entry?.oid ?? []);
  }

  record({ id, at, files, unclear, hidden }, state) {
    const plain = (entry) => entry && { mode: entry.mode, ...(entry.perm !== undefined && { perm: entry.perm }), size: entry.size, ...(entry.oid ? { oid: entry.oid } : { stamp: entry.stamp }) };
    const mine = [...files].filter(([, { before, after }]) => !same(before, after));
    const clear = mine.filter(([name, { mixed }]) => !mixed && !unclear.has(name));
    const known = new Set(clear.map(([name]) => name));
    return {
      id,
      at,
      top: this.top,
      state,
      files: Object.fromEntries(clear.map(([name, { before, after }]) => [name, { before: plain(before), after: plain(after) }])),
      left: [...new Set([...mine.map(([name]) => name), ...unclear])].filter((name) => !known.has(name)).sort(),
      repositories: (this.last?.repositories ?? []).filter((name) => !covers(hidden, name)),
    };
  }

  /** The folders that came and went with the files of a request. */
  async foldersOf({ at, files }) {
    const made = new Set();
    const gone = new Set();
    for (const [name, { before, after }] of Object.entries(files)) {
      if (before && after) continue;
      for (let up = path.posix.dirname(name); up !== "."; up = path.posix.dirname(up)) {
        if (made.has(up) || gone.has(up)) break;
        const stat = await lstat(this.path(up));
        if (after ? stat?.isDirectory() && !(stat.birthtimeMs > 0 && stat.birthtimeMs < at - TICK) : !stat?.isDirectory()) (after ? made : gone).add(up);
      }
    }
    return { made: [...made], gone: [...gone] };
  }
}

module.exports = { Folder, same, each, LIMITS };
