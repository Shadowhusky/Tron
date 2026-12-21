/** What terminals printed last, in memory and on disk. server/handlers/sessionHistory.ts is a byte-identical copy. */
import fs from "fs";
import path from "path";

/** Characters kept of a session. They are held in pieces, and the oldest piece goes first. */
export const MOST = 100_000;
const PIECE = 8_192;
/** A longer control string is a picture or copied text: nothing to read again. */
const LONGEST_STRING = 16_384;

/** The first change reaches the disk soon, the next ones at most every two seconds, and never more than 30 KB a second. */
const SOON_MS = 250;
const SAVE_EVERY_MS = 2_000;
const BYTES_PER_MS = 30;

const KEPT_FOR_MS = 24 * 60 * 60 * 1000;
const MOST_FILES = 50;
const PRIVATE = { mode: 0o600 };

/** A control sequence that has begun and not ended yet. */
// eslint-disable-next-line no-control-regex
const UNFINISHED = /^\x1b(?:[\x00-\x17\x19\x1c-\x2f\x7f]{0,99}|\[[\x00-\x17\x19\x1c-\x3f\x7f]{0,999}|\][^\x07\x18\x1a\x1b]*\x1b?|[PX^_][^\x18\x1a\x1b]*\x1b?)$/;

/** Where such a sequence begins, or the length of the text. */
function unfinishedAt(text: string): number {
  if (!text.includes("\x1b")) return text.length;
  // An ESC at the very end can be half of the ESC \ that ends a string.
  const atEnd = text.endsWith("\x1b");
  const last = text.lastIndexOf("\x1b", text.length - (atEnd ? 2 : 1));
  if (last >= 0 && UNFINISHED.test(text.slice(last))) return last;
  return atEnd ? text.length - 1 : text.length;
}

/** Its pieces never begin or end inside a control sequence. */
export class SessionHistory {
  private readonly pieces: string[] = [];
  private length = 0;
  /** A sequence that is still arriving. Of a string that got too long only the first two characters. */
  private open = "";
  private skips = false;

  /** Whatever `text` leaves unfinished will never be finished. */
  constructor(text = "") {
    this.add(text);
    this.open = "";
    this.skips = false;
  }

  /** Everything up to the last complete control sequence. */
  get whole(): string {
    return this.pieces.join("");
  }

  /** With the start of a sequence whose end is still to come. */
  get text(): string {
    return this.whole + this.open;
  }

  /** Returns what is complete now. */
  add(data: string): string {
    if (data.length <= PIECE) return this.take(data);
    return data.match(/[^]{1,8192}/gu)!.map((part) => this.take(part)).join("");
  }

  private take(data: string): string {
    let text = this.open + data;
    if (this.skips) {
      // eslint-disable-next-line no-control-regex
      const rest = text.slice(2).match(text[1] === "]" ? /[\x07\x18\x1a]([^]*)|\x1b[^]*/ : /[\x18\x1a]([^]*)|\x1b[^]*/);
      if (!rest) return "";
      this.skips = false;
      text = rest[1] ?? rest[0];
    }
    const end = unfinishedAt(text);
    this.skips = text.length - end > LONGEST_STRING;
    this.open = text.slice(end, this.skips ? end + 2 : undefined);
    if (end > 0) this.keep(text.slice(0, end));
    return text.slice(0, end);
  }

  private keep(text: string) {
    const last = this.pieces.length - 1;
    if (last >= 0 && this.pieces[last].length < PIECE) this.pieces[last] += text;
    else this.pieces.push(text);
    this.length += text.length;
    while (this.length > MOST) this.length -= this.pieces.shift()!.length;
  }
}

export class HistoryStore {
  private readonly folder: () => string;
  private readonly sessions = new Map<string, SessionHistory>();
  private readonly inMemory = new Set<string>();
  private readonly changed = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private notBefore = 0;
  private writing: SessionHistory | null = null;

  constructor(folder: () => string) {
    this.folder = folder;
  }

  /** Goes on with what is known of the session, from its last run too. With `onDisk` off nothing of it is ever written. */
  open(id: string, onDisk = true): SessionHistory {
    const known = this.sessions.get(id);
    if (known) return known;
    if (!onDisk) this.inMemory.add(id);
    const history = new SessionHistory(onDisk ? this.saved(id) : "");
    this.sessions.set(id, history);
    return history;
  }

  /** Returns what is complete now, see `SessionHistory.add`. */
  add(id: string, data: string): string {
    const complete = this.open(id).add(data);
    this.touch(id);
    return complete;
  }

  /** Of a session that is not running: what its last run left on disk. */
  text(id: string): string {
    return this.sessions.get(id)?.text ?? this.saved(id);
  }

  replace(id: string, text: string) {
    this.sessions.set(id, new SessionHistory(text));
    this.touch(id);
  }

  /** The file stays for the next run. */
  close(id: string) {
    this.save(id);
    this.forget(id);
  }

  remove(id: string) {
    this.forget(id);
    fs.rmSync(this.file(id), { force: true });
  }

  /** For the moments after which there may be no later: the app ends, the computer sleeps, a page has crashed. */
  saveAll() {
    for (const id of this.sessions.keys()) this.save(id);
  }

  closeAll() {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  stats(): { fileCount: number; totalBytes: number } {
    const files = this.files().filter(({ file }) => file.endsWith(".txt"));
    return { fileCount: files.length, totalBytes: files.reduce((sum, { size }) => sum + size, 0) };
  }

  /** Running sessions keep theirs in memory. */
  clearFiles(): { deletedCount: number } {
    const files = this.files();
    for (const { file } of files) fs.rmSync(file, { force: true });
    return { deletedCount: files.length };
  }

  /** Sessions that nobody came back to. */
  tidy() {
    const files = this.files().sort((a, b) => b.at - a.at);
    files.forEach(({ file, at }, i) => {
      if (i >= MOST_FILES || Date.now() - at > KEPT_FOR_MS) fs.rmSync(file, { force: true });
    });
  }

  private file(id: string): string {
    return path.join(this.folder(), `${path.basename(id)}.txt`);
  }

  private files(): { file: string; size: number; at: number }[] {
    try {
      return fs.readdirSync(this.folder()).flatMap((name) => {
        const file = path.join(this.folder(), name);
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        return stat ? [{ file, size: stat.size, at: stat.mtimeMs }] : [];
      });
    } catch {
      return [];
    }
  }

  private saved(id: string): string {
    try {
      return fs.readFileSync(this.file(id), "utf-8");
    } catch {
      return "";
    }
  }

  private forget(id: string) {
    if (this.writing === this.sessions.get(id)) this.writing = null;
    this.sessions.delete(id);
    this.inMemory.delete(id);
    this.changed.delete(id);
  }

  private touch(id: string) {
    if (this.inMemory.has(id)) return;
    this.changed.add(id);
    this.saveSoon();
  }

  private saveSoon() {
    this.timer ??= setTimeout(() => void this.saveChanged(), Math.max(SOON_MS, this.notBefore - Date.now()));
  }

  private save(id: string) {
    const history = this.sessions.get(id);
    if (!history || this.inMemory.has(id)) return;
    if (this.writing === history) this.writing = null;
    this.changed.delete(id);
    const file = this.file(id);
    try {
      fs.mkdirSync(this.folder(), { recursive: true });
      fs.writeFileSync(`${file}.now`, history.whole, PRIVATE);
      fs.renameSync(`${file}.now`, file);
    } catch (error) {
      console.error("[Terminal] Could not save the history of a session:", error);
    }
  }

  private async saveChanged() {
    const began = Date.now();
    let bytes = 0;
    for (const id of [...this.changed]) {
      const history = this.sessions.get(id);
      this.changed.delete(id);
      if (!history) continue;
      const file = this.file(id);
      const text = Buffer.from(history.whole);
      this.writing = history;
      try {
        await fs.promises.mkdir(this.folder(), { recursive: true });
        await fs.promises.writeFile(`${file}.new`, text, PRIVATE);
        bytes += text.length;
        if (this.writing === history) fs.renameSync(`${file}.new`, file);
        else fs.rmSync(`${file}.new`, { force: true }); // closed or saved at once meanwhile
      } catch (error) {
        console.error("[Terminal] Could not save the history of a session:", error);
      }
    }
    this.notBefore = began + Math.max(SAVE_EVERY_MS, bytes / BYTES_PER_MS);
    this.writing = null;
    this.timer = null;
    if (this.changed.size) this.saveSoon();
  }
}
