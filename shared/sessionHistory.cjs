// What terminals printed last, in memory and on disk.
const fs = require("node:fs");
const path = require("node:path");
const { note, TRY_AGAIN_MS, writeFile, writeFileLater } = require("./files.cjs");
const { Sequences } = require("./sequences.cjs");

/** Characters kept of a session. They are held in pieces, and the oldest piece goes first. */
const MOST = 100_000;
const PIECE = 8_192;

/** The first change reaches the disk soon, the next ones at most every two seconds, and never more than 30 KB a second. */
const SOON_MS = 250;
const SAVE_EVERY_MS = 2_000;
const BYTES_PER_MS = 30;

/** Closing a session removes its file. These are for sessions that somebody may still come back to, after a holiday too. */
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const MOST_FILES = 300;

/** Its pieces never begin or end inside a control sequence. */
class SessionHistory {
  #pieces = [];
  #length = 0;
  #sequences = new Sequences();
  /** How much was added, and how much of it when something was left out last. */
  #added = 0;
  #gapAt = 0;

  /** Whatever `text` leaves unfinished will never be finished. */
  constructor(text = "") {
    this.add(text);
    this.#sequences = new Sequences();
    this.#gapAt = this.#added;
  }

  /** Everything up to the last complete control sequence. */
  get whole() {
    return this.#pieces.join("");
  }

  /** With the start of a sequence whose end is still to come. */
  get text() {
    return this.whole + this.#sequences.open;
  }

  /** The last `count` characters that were added, or null when some of them were not kept. */
  last(count) {
    const text = this.text;
    return count > text.length || this.#added - count < this.#gapAt ? null : text.slice(text.length - count);
  }

  /** Returns what is complete now. */
  add(data) {
    this.#added += data.length;
    if (data.length <= PIECE) return this.#take(data);
    return data.match(/[^]{1,8192}/gu).map((part) => this.#take(part)).join("");
  }

  #take(data) {
    const skipped = this.#sequences.skips;
    const complete = this.#sequences.take(data);
    if (this.#sequences.skips) this.#gapAt = Infinity;
    else if (skipped) this.#gapAt = this.#added;
    if (complete) this.#keep(complete);
    return complete;
  }

  #keep(text) {
    const last = this.#pieces.length - 1;
    if (last >= 0 && this.#pieces[last].length < PIECE) this.#pieces[last] += text;
    else this.#pieces.push(text);
    this.#length += text.length;
    while (this.#length > MOST) this.#length -= this.#pieces.shift().length;
  }
}

class HistoryStore {
  #folder;
  #sessions = new Map();
  #pictures = new Map();
  #inMemory = new Set();
  #changed = new Set();
  #timer = null;
  #notBefore = 0;
  #writing = null;

  /** `folder` is asked for each time: tests and development move it after the start. */
  constructor(folder) {
    this.#folder = folder;
  }

  /** What such a session leaves on the disk is what `picture` says, unless that is null. */
  keepPicture(id, picture) {
    this.#pictures.set(id, picture);
  }

  /** Goes on with what is known of the session, from its last run too. With `onDisk` off nothing of it is ever written. */
  open(id, onDisk = true) {
    const known = this.#sessions.get(id);
    if (known) return known;
    if (!onDisk) this.#inMemory.add(id);
    const history = new SessionHistory(onDisk ? this.saved(id) : "");
    this.#sessions.set(id, history);
    return history;
  }

  /** Returns what is complete now, see `SessionHistory.add`. */
  add(id, data) {
    const complete = this.open(id).add(data);
    this.#touch(id);
    return complete;
  }

  /** See `SessionHistory.last`. */
  last(id, count) {
    return this.#sessions.get(id)?.last(count) ?? null;
  }

  /** Of a session that is not running: what its last run left on disk. */
  text(id) {
    return this.#sessions.get(id)?.text ?? this.saved(id);
  }

  replace(id, text) {
    this.#sessions.set(id, new SessionHistory(text));
    this.#touch(id);
  }

  /** The file stays for the next run. */
  close(id) {
    this.#save(id);
    this.#forget(id);
  }

  remove(id) {
    this.#forget(id);
    fs.rmSync(this.#file(id), { force: true });
  }

  /** For the moments after which there may be no later: the app ends, the computer sleeps, a page has crashed. */
  saveAll() {
    for (const id of this.#sessions.keys()) this.#save(id);
  }

  closeAll() {
    for (const id of [...this.#sessions.keys()]) this.close(id);
  }

  /** `isOwn` picks the sessions that count, by their id. */
  stats(isOwn = () => true) {
    const files = this.#files().filter(({ file }) => file.endsWith(".txt") && isOwn(path.parse(file).name));
    return { fileCount: files.length, totalBytes: files.reduce((sum, { size }) => sum + size, 0) };
  }

  /** Running sessions keep theirs in memory. `isOwn` picks the sessions whose files go. */
  clearFiles(isOwn = () => true) {
    const files = this.#files().filter(({ file }) => isOwn(path.parse(file).name));
    for (const { file } of files) fs.rmSync(file, { force: true });
    return { deletedCount: files.length };
  }

  /** Removes the files of sessions that nobody came back to. */
  tidy() {
    const files = this.#files().sort((a, b) => b.at - a.at);
    files.forEach(({ file, at }, i) => {
      if (i >= MOST_FILES || Date.now() - at > KEPT_FOR_MS) fs.rmSync(file, { force: true });
    });
  }

  #file(id) {
    return path.join(this.#folder(), `${path.basename(id)}.txt`);
  }

  #files() {
    try {
      return fs.readdirSync(this.#folder()).flatMap((name) => {
        const file = path.join(this.#folder(), name);
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        return stat ? [{ file, size: stat.size, at: stat.mtimeMs }] : [];
      });
    } catch {
      return [];
    }
  }

  /** What a session left on the disk: its picture, or from an older Tron all it had printed. */
  saved(id) {
    try {
      return fs.readFileSync(this.#file(id), "utf-8");
    } catch {
      return "";
    }
  }

  #forget(id) {
    if (this.#writing === this.#sessions.get(id)) this.#writing = null;
    this.#sessions.delete(id);
    this.#pictures.delete(id);
    this.#inMemory.delete(id);
    this.#changed.delete(id);
    note(this.#file(id));
  }

  #left(id, history) {
    return this.#pictures.get(id)?.() ?? history.whole;
  }

  #touch(id) {
    if (this.#inMemory.has(id)) return;
    this.#changed.add(id);
    this.#saveSoon();
  }

  #saveSoon() {
    this.#timer ??= setTimeout(() => void this.#saveChanged(), Math.max(SOON_MS, this.#notBefore - Date.now()));
  }

  #save(id) {
    const history = this.#sessions.get(id);
    if (!history || this.#inMemory.has(id)) return;
    if (this.#writing === history) this.#writing = null;
    this.#changed.delete(id);
    try {
      writeFile(this.#file(id), this.#left(id, history));
      note(this.#file(id));
    } catch (error) {
      this.#notSaved(id, error);
    }
  }

  #notSaved(id, error) {
    console.error("[Terminal] Could not save what a session printed:", error.message);
    if (!this.#sessions.has(id)) return;
    note(this.#file(id), error);
    this.#changed.add(id);
  }

  async #saveChanged() {
    const began = Date.now();
    let bytes = 0;
    let failed = false;
    for (const id of [...this.#changed]) {
      const history = this.#sessions.get(id);
      this.#changed.delete(id);
      if (!history) continue;
      const text = this.#left(id, history);
      bytes += Buffer.byteLength(text);
      this.#writing = history;
      // Not wanted any more once the session is closed or saved at once.
      await writeFileLater(this.#file(id), text, () => this.#writing === history).then(
        () => note(this.#file(id)),
        (error) => {
          failed = true;
          this.#notSaved(id, error);
        },
      );
    }
    this.#writing = null;
    this.#timer = null;
    this.#notBefore = began + Math.max(failed ? TRY_AGAIN_MS : SAVE_EVERY_MS, bytes / BYTES_PER_MS);
    if (this.#changed.size) this.#saveSoon();
  }
}

module.exports = { SessionHistory, HistoryStore, MOST };
