const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { promisify } = require("util");
const { fs, git, lstat, WINDOWS, MB } = require("./git.cjs");
const { readDiff, TOO_LARGE } = require("./changesView.cjs");
const { writeFileLater } = require("./files.cjs");

const deflate = promisify(zlib.deflate);
const inflate = promisify(zlib.inflate);

const HOUR = 3_600_000;
const KEPT_FOR = 7 * 24 * HOUR;
const ROOM = 1024 * MB;

const isId = (id) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);

/** Puts a finished file in the place of another one. On Windows a scanner may hold it for a moment. */
async function replace(temporary, file) {
  for (let i = 0; ; i++) {
    try {
      return await fs.promises.rename(temporary, file);
    } catch (error) {
      if (!WINDOWS || i === 4 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 60 * (i + 1)));
    }
  }
}

const writeJson = (file, value) => writeFileLater(file, JSON.stringify(value));

async function readJson(file) {
  try {
    return JSON.parse(await fs.promises.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/** A git store of our own, with what files held before and after a request. */
class Store {
  constructor(dir, plain, { keptFor = KEPT_FOR, room = ROOM } = {}) {
    this.dir = dir;
    this.plain = plain;
    this.limits = { keptFor, room };
    this.git = path.join(dir, "store");
    this.requests = path.join(dir, "requests");
    this.folders = path.join(dir, "folders");
    this.touched = new Set();
    this.writing = new Map();
  }

  async open() {
    for (const dir of [path.join(this.git, "objects"), path.join(this.git, "refs"), this.requests, this.folders])
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(path.join(this.git, "HEAD"), "ref: refs/heads/none\n");
    await fs.promises.writeFile(path.join(this.git, "config"), `[core]\n\trepositoryformatversion = 0\n\tbare = true\n\tbigFileThreshold = ${TOO_LARGE}\n`);
  }

  file(id) {
    return path.join(this.git, "objects", id.slice(0, 2), id.slice(2));
  }

  async write(content, type = "blob") {
    const data = Buffer.concat([Buffer.from(`${type} ${content.length}\0`), content]);
    const id = crypto.createHash("sha1").update(data).digest("hex");
    this.touched.add(id);
    // Files with the same content come at the same time, and Windows refuses one of two that go to the same place.
    if (!this.writing.has(id)) this.writing.set(id, this.put(id, data).finally(() => this.writing.delete(id)));
    await this.writing.get(id);
    return id;
  }

  async put(id, data) {
    const file = this.file(id);
    const now = new Date();
    if (await fs.promises.utimes(file, now, now).then(() => true, () => false)) return;
    await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = path.join(path.dirname(file), `tmp-${crypto.randomUUID()}`);
    try {
      await fs.promises.writeFile(temporary, await deflate(data, { level: 1 }), { mode: 0o600 });
      await replace(temporary, file);
    } catch (error) {
      await fs.promises.rm(temporary, { force: true }).catch(() => {});
      if (!(await this.has(id))) throw error;
    }
  }

  /** The content, or null when it is gone or damaged. */
  async read(id) {
    try {
      const data = await inflate(await fs.promises.readFile(this.file(id)));
      if (crypto.createHash("sha1").update(data).digest("hex") !== id) return null;
      return data.subarray(data.indexOf(0) + 1);
    } catch {
      return null;
    }
  }

  has(id) {
    return fs.promises.access(this.file(id)).then(() => true, () => false);
  }

  /** `files`: pairs of a path and { mode, oid }. */
  async writeTree(files) {
    const root = new Map();
    for (const [name, { mode, oid }] of files) {
      const folders = name.split("/");
      const last = folders.pop();
      let at = root;
      for (const folder of folders) at = at.get(folder) ?? at.set(folder, new Map()).get(folder);
      at.set(last, { mode, oid });
    }
    const write = async (folder) => {
      const entries = await Promise.all(
        [...folder].map(async ([name, value]) => {
          const inside = value instanceof Map;
          return { sort: Buffer.from(inside ? `${name}/` : name), name, mode: inside ? "40000" : value.mode, oid: inside ? await write(value) : value.oid };
        }),
      );
      entries.sort((a, b) => Buffer.compare(a.sort, b.sort));
      return this.write(Buffer.concat(entries.flatMap(({ mode, name, oid }) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, "hex")])), "tree");
    };
    return write(root);
  }

  diff(before, after, options) {
    const env = { ...this.plain, GIT_DIR: this.git };
    return readDiff((args, more) => git(args, { cwd: this.git, env, time: 12_000, ...more }), [before, after], options);
  }

  loadRequest(id) {
    return isId(id) ? readJson(path.join(this.requests, `${id}.json`)) : null;
  }

  saveRequest(record) {
    return writeJson(path.join(this.requests, `${record.id}.json`), record);
  }

  dropRequest(id) {
    return fs.promises.rm(path.join(this.requests, `${id}.json`), { force: true });
  }

  async allRequests() {
    const names = await fs.promises.readdir(this.requests).catch(() => []);
    return (await Promise.all(names.filter((name) => name.endsWith(".json")).map((name) => readJson(path.join(this.requests, name))))).filter((record) => isId(record?.id));
  }

  loadFolder(key) {
    return readJson(path.join(this.folders, `${key}.json`));
  }

  saveFolder(key, folder) {
    return writeJson(path.join(this.folders, `${key}.json`), folder);
  }

  /** Lets go of what is older than a week, then of the oldest until the rest fits. `inUse` gives the contents that open requests need. */
  async tidy(inUse, now = Date.now()) {
    this.touched.clear();
    const { keptFor, room } = this.limits;
    const kept = [];
    for (const record of await this.allRequests()) {
      if (now - record.at > keptFor) await this.dropRequest(record.id);
      else kept.push({ at: record.at, ids: idsOf(record), drop: () => this.dropRequest(record.id) });
    }
    for (const name of await fs.promises.readdir(this.folders)) {
      const file = path.join(this.folders, name);
      const folder = await readJson(file);
      const drop = () => fs.promises.rm(file, { force: true });
      if (!folder || now - folder.at > keptFor) await drop();
      else kept.push({ at: folder.at, ids: Object.values(folder.files).map((entry) => entry.oid).filter(Boolean), drop });
    }
    const sizes = new Map();
    for (const start of await fs.promises.readdir(path.join(this.git, "objects")))
      for (const rest of await fs.promises.readdir(path.join(this.git, "objects", start)).catch(() => [])) {
        const stat = await lstat(path.join(this.git, "objects", start, rest));
        if (stat) sizes.set(start + rest, { size: stat.size, at: stat.mtimeMs });
      }
    kept.sort((a, b) => b.at - a.at);
    const needed = new Set(inUse());
    let used = 0;
    let full = false;
    for (const id of needed) used += sizes.get(id)?.size ?? 0;
    for (const { ids, drop } of kept) {
      const more = ids.filter((id) => !needed.has(id));
      const size = more.reduce((sum, id) => sum + (sizes.get(id)?.size ?? 0), 0);
      full ||= used + size > room;
      if (full) {
        await drop();
        continue;
      }
      used += size;
      for (const id of more) needed.add(id);
    }
    for (const id of inUse()) needed.add(id);
    // What was written a moment ago may belong to something that is not saved yet.
    for (const [id, { at }] of sizes) if (!needed.has(id) && !this.touched.has(id) && now - at > HOUR) fs.rmSync(this.file(id), { force: true });
    return { size: used };
  }
}

const idsOf = (record) => Object.values(record.files).flatMap(({ before, after }) => [before?.oid, after?.oid]).filter(Boolean);

module.exports = { Store, writeJson, readJson, replace, isId, HOUR };
