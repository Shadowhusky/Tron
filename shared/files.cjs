// Every file of ours, in the app and in the server, is written beside its place and
// then renamed, so a crash leaves the old one or the new one. Only its owner can read it.
const fs = require("node:fs");
const path = require("node:path");

const LEFT_BEHIND = 60_000;
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
/** Errors that will still be there next time. After any other the file may be fine. */
const LASTING = new Set(["EPERM", "EACCES", "EISDIR"]);

let written = 0;
const beside = (file) => `${file}.${process.pid}-${++written}.tmp`;

/** Some people keep these files elsewhere and leave a link in their place. */
function place(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

/** On Windows a virus scanner can hold a file for a moment. */
function rename(from, to) {
  for (let tries = 1; ; tries++) {
    try {
      return fs.renameSync(from, to);
    } catch (error) {
      if (process.platform !== "win32" || tries === 10 || !HELD.has(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, tries * 10);
    }
  }
}

/** `text` is a string or a list of them. */
function writeFile(file, text) {
  const to = place(file);
  const from = beside(to);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    const out = fs.openSync(from, "wx", 0o600);
    try {
      fs.writeFileSync(out, Array.isArray(text) ? text.join("") : text);
      fs.fsyncSync(out);
    } finally {
      fs.closeSync(out);
    }
    rename(from, to);
  } catch (error) {
    fs.rmSync(from, { force: true });
    throw error;
  }
}

/** The same without waiting for the disk. `wanted` is asked last: a newer text may already be in place. */
async function writeFileLater(file, text, wanted = () => true) {
  const to = place(file);
  const from = beside(to);
  try {
    await fs.promises.mkdir(path.dirname(to), { recursive: true });
    const out = await fs.promises.open(from, "wx", 0o600);
    try {
      await out.writeFile(text);
      await out.sync();
    } finally {
      await out.close();
    }
    if (wanted()) rename(from, to);
    else fs.rmSync(from, { force: true });
  } catch (error) {
    fs.rmSync(from, { force: true });
    throw error;
  }
}

function setAside(file) {
  const name = `${file}.broken-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}`;
  let to = name;
  for (let n = 2; fs.existsSync(to); n++) to = `${name}-${n}`;
  rename(file, to);
  return to;
}

/**
 * What a JSON file holds, or undefined when there is none. One that cannot be read is
 * renamed, so that nothing takes its place unnoticed, and `onBroken` hears its new name.
 */
function readJson(file, onBroken) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    if (!(error instanceof SyntaxError) && !LASTING.has(error.code)) throw error;
    const kept = setAside(file);
    onBroken?.(kept, error);
    return undefined;
  }
}

/** Removes what a crash left beside a file. It can hold what the file no longer shows. */
function sweep(file) {
  const to = place(file);
  let names = [];
  try {
    names = fs.readdirSync(path.dirname(to));
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(`${path.basename(to)}.`) || !name.endsWith(".tmp")) continue;
    const left = path.join(path.dirname(to), name);
    try {
      if (Date.now() - fs.statSync(left).mtimeMs > LEFT_BEHIND) fs.rmSync(left);
    } catch {
      // Somebody else was faster.
    }
  }
}

const TRY_AGAIN_MS = 5_000;
/** What could not be written last time, with the reason that the system gave. */
const failing = new Map();
let hears = () => {};
/** Why something new is not kept, like "ENOSPC", or null when all of it is. */
const trouble = () => [...failing.values()].at(-1) ?? null;
/** `hear` is told whenever that changes. */
const onTrouble = (hear) => void (hears = hear);
/** How writing a file went. Without an `error` it is fine, or not wanted any more. */
function note(file, error) {
  const before = trouble();
  if (error) failing.set(file, error.code ?? "EIO");
  else failing.delete(file);
  if (trouble() !== before) hears(trouble());
}

const unsaved = new Set();
let ending = false;

/** Writes everything that is still on its way, for example before the computer sleeps. */
function flushAll() {
  for (const writer of [...unsaved]) writer.flush();
}

/** The same, and from here on each change is written at once. */
function finishWriting() {
  ending = true;
  flushAll();
}
process.on("exit", finishWriting);

/** Keeps a file up to date behind the scenes. One write at a time: what changes meanwhile goes into the next. What did not work is tried again. */
class Writer {
  #file;
  #text;
  #onError;
  #last = Promise.resolve();
  #next = null;
  #changed = false;
  #round = 0;
  #again;

  constructor(file, text, onError) {
    this.#file = file;
    this.#text = text;
    this.#onError = onError;
  }

  /** Something is newer here than on the disk. */
  get waiting() {
    return unsaved.has(this);
  }

  /** Answers when everything up to now is on the disk, and whether that worked. */
  save() {
    this.#changed = true;
    unsaved.add(this);
    if (ending) return Promise.resolve(this.flush());
    if (!this.#next) this.#last = this.#next = this.#last.then(() => this.#write());
    return this.#next;
  }

  async #write() {
    this.#next = null;
    if (!this.#changed) return true;
    this.#changed = false;
    const round = ++this.#round;
    try {
      await writeFileLater(this.#file, this.#text(), () => round === this.#round);
    } catch (error) {
      return this.#failed(error);
    }
    if (!this.#changed) unsaved.delete(this);
    note(this.#file);
    return true;
  }

  #failed(error) {
    if (!failing.has(this.#file)) this.#onError?.(error);
    note(this.#file, error);
    clearTimeout(this.#again);
    this.#again = setTimeout(() => this.waiting && void this.save(), TRY_AGAIN_MS).unref();
    return false;
  }

  /** The same without waiting, for the end. */
  flush() {
    if (!this.waiting) return true;
    this.#round++;
    this.#changed = false;
    try {
      writeFile(this.#file, this.#text());
    } catch (error) {
      return this.#failed(error);
    }
    unsaved.delete(this);
    note(this.#file);
    return true;
  }
}

/** The app is one archive, and next to it are the files that other programs start. */
const outside = (file) => file.replace(/([\\/]app\.asar)(?=[\\/])/, "$1.unpacked");

module.exports = { outside, writeFile, writeFileLater, readJson, sweep, Writer, flushAll, finishWriting, trouble, onTrouble, note, TRY_AGAIN_MS };
