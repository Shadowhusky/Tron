// What terminals printed last, in memory and on disk.
const fs = require("node:fs");
const path = require("node:path");
const { writeFile, writeFileLater } = require("./files.cjs");

/** Characters kept of a session. They are held in pieces, and the oldest piece goes first. */
const MOST = 100_000;
const PIECE = 8_192;
/** A longer control string is a picture or copied text: nothing to read again. */
const LONGEST_STRING = 16_384;

/** The first change reaches the disk soon, the next ones at most every two seconds, and never more than 30 KB a second. */
const SOON_MS = 250;
const SAVE_EVERY_MS = 2_000;
const BYTES_PER_MS = 30;

/** Closing a session removes its file. These are for sessions that somebody may still come back to, after a holiday too. */
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const MOST_FILES = 300;

/** A control sequence that has begun and not ended yet. */
const UNFINISHED = /^\x1b(?:[\x00-\x17\x19\x1c-\x2f\x7f]{0,99}|\[[\x00-\x17\x19\x1c-\x3f\x7f]{0,999}|\][^\x07\x18\x1a\x1b]*\x1b?|[PX^_][^\x18\x1a\x1b]*\x1b?)$/;

/** Where such a sequence begins, or the length of the text. */
function unfinishedAt(text) {
  if (!text.includes("\x1b")) return text.length;
  // An ESC at the very end can be half of the ESC \ that ends a string.
  const atEnd = text.endsWith("\x1b");
  const last = text.lastIndexOf("\x1b", text.length - (atEnd ? 2 : 1));
  if (last >= 0 && UNFINISHED.test(text.slice(last))) return last;
  return atEnd ? text.length - 1 : text.length;
}

/** Its pieces never begin or end inside a control sequence. */
class SessionHistory {
  #pieces = [];
  #length = 0;
  /** A sequence that is still arriving. Of a string that got too long only the first two characters. */
  #open = "";
  #skips = false;
  /** How much was added, and how much of it when something was left out last. */
  #added = 0;
  #gapAt = 0;

  /** Whatever `text` leaves unfinished will never be finished. */
  constructor(text = "") {
    this.add(text);
    this.#open = "";
    this.#skips = false;
    this.#gapAt = this.#added;
  }

  /** Everything up to the last complete control sequence. */
  get whole() {
    return this.#pieces.join("");
  }

  /** With the start of a sequence whose end is still to come. */
  get text() {
    return this.whole + this.#open;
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
    let text = this.#open + data;
    if (this.#skips) {
      const rest = text.slice(2).match(text[1] === "]" ? /[\x07\x18\x1a]([^]*)|\x1b[^]*/ : /[\x18\x1a]([^]*)|\x1b[^]*/);
      if (!rest) return "";
      this.#skips = false;
      this.#gapAt = this.#added;
      text = rest[1] ?? rest[0];
    }
    const end = unfinishedAt(text);
    this.#skips = text.length - end > LONGEST_STRING;
    if (this.#skips) this.#gapAt = Infinity;
    this.#open = text.slice(end, this.#skips ? end + 2 : undefined);
    if (end > 0) this.#keep(text.slice(0, end));
    return text.slice(0, end);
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
  #inMemory = new Set();
  #changed = new Set();
  #timer = null;
  #notBefore = 0;
  #writing = null;

  /** `folder` is asked for each time: tests and development move it after the start. */
  constructor(folder) {
    this.#folder = folder;
  }

  /** Goes on with what is known of the session, from its last run too. With `onDisk` off nothing of it is ever written. */
  open(id, onDisk = true) {
    const known = this.#sessions.get(id);
    if (known) return known;
    if (!onDisk) this.#inMemory.add(id);
    const history = new SessionHistory(onDisk ? this.#saved(id) : "");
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
    return this.#sessions.get(id)?.text ?? this.#saved(id);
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

  #saved(id) {
    try {
      return fs.readFileSync(this.#file(id), "utf-8");
    } catch {
      return "";
    }
  }

  #forget(id) {
    if (this.#writing === this.#sessions.get(id)) this.#writing = null;
    this.#sessions.delete(id);
    this.#inMemory.delete(id);
    this.#changed.delete(id);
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
      writeFile(this.#file(id), history.whole);
    } catch (error) {
      notSaved(error);
    }
  }

  async #saveChanged() {
    const began = Date.now();
    let bytes = 0;
    for (const id of [...this.#changed]) {
      const history = this.#sessions.get(id);
      this.#changed.delete(id);
      if (!history) continue;
      const text = history.whole;
      bytes += Buffer.byteLength(text);
      this.#writing = history;
      // Not wanted any more once the session is closed or saved at once.
      await writeFileLater(this.#file(id), text, () => this.#writing === history).catch(notSaved);
    }
    this.#writing = null;
    this.#timer = null;
    this.#notBefore = began + Math.max(SAVE_EVERY_MS, bytes / BYTES_PER_MS);
    if (this.#changed.size) this.#saveSoon();
  }
}

function notSaved(error) {
  console.error("[Terminal] Could not save what a session printed:", error);
}

module.exports = { SessionHistory, HistoryStore, MOST };
