// What a terminal shows, kept beside its shell. A page that opens the terminal later draws this, and then it shows the
// same as a page that was there all the time: text and colours, the marks of its commands, and what keys and mouse do.
const { Terminal } = require("@xterm/headless");
const { Unicode11Addon } = require("@xterm/addon-unicode11");
const { pictureText } = require("./pictureText.cjs");
const { Sequences } = require("./sequences.cjs");
const { makeSturdy } = require("./sturdy.cjs");

const ROWS_ABOVE = 5_000;
/** How many rows above its screen a session leaves on the disk. */
const ROWS_LEFT = 1_000;
/** Reading along never keeps the shells waiting for longer than this. */
const SLICE_MS = 4;
/** With this much still to read, whoever prints it waits. */
const MOST_WAITING = 2_000_000;
/** What Tron's shells say about their commands, see shellIntegration.cjs. */
const MARKS = /^Tron(?:Prompt$|BlockStart;|BlockEnd;|Branch;)/;
/** At the end of what a session leaves: it stood at a prompt behind which nobody had typed. */
const EMPTY = "TronEmpty";
const SIZE = /^\x1b\]1337;TronSize;(\d{1,4});(\d{1,4})\x07/;
/** Whatever a page says: every cell takes some room. */
const LARGEST = { cols: 2_000, rows: 1_000 };
const sizeOf = (cols, rows) => ({ cols: Math.min(Math.max(2, cols), LARGEST.cols), rows: Math.min(Math.max(1, rows), LARGEST.rows) });
const OTHER_SCREEN = /\x1b\[\?(?:1049|1047|47)([hl])/;

class Picture {
  #term;
  #sequences = new Sequences();
  #marks = new Set();
  #waiting = [];
  #length = 0;
  #next = null;
  #hasFailed = false;
  /** Where the cursor stands behind a new prompt. zsh takes pastes from that moment on. */
  #ready = null;
  /** Where the program was started that ran in the shell before this one, and where that has gone on. */
  #before = null;
  #goesOnAt = null;

  /** `windows` is the build of the console that a shell of Windows runs in. What pages do about it is in windows.ts. */
  constructor({ cols, rows, windows }) {
    this.#term = new Terminal({
      ...sizeOf(cols, rows),
      scrollback: ROWS_ABOVE,
      allowProposedApi: true,
      logLevel: "off",
      ...(windows && { windowsPty: { backend: "conpty", buildNumber: windows }, scrollOnEraseInDisplay: true }),
    });
    makeSturdy(this.#term);
    this.#term.loadAddon(new Unicode11Addon());
    this.#term.unicode.activeVersion = "11";
    this.#term.parser.registerOscHandler(1337, (words) => this.#mark(words));
    this.#term.parser.registerCsiHandler({ prefix: "?", final: "h" }, (modes) => {
      if (modes.includes(2004) && this.#prompt()) {
        this.#ready?.marker?.dispose();
        this.#ready = { x: this.#term.buffer.active.cursorX, marker: this.#term.registerMarker(0) };
      }
      return false;
    });
    this.#term.buffer.onBufferChange(({ type }) => type === "normal" && this.#calm());
  }

  /**
   * Goes on from what an earlier shell has left: its picture (see `left`), or all it had printed, from an older Tron.
   * Its programs are gone, and so is what they have set.
   */
  begin(left) {
    if (!this.#term) return;
    const { cols, rows } = this.#term;
    const size = SIZE.exec(left);
    if (size) this.resize(Number(size[1]), Number(size[2]));
    // Up to the end of a program whose start is missing there is only what it drew.
    const first = OTHER_SCREEN.exec(left);
    this.write(first?.[1] === "l" ? left.slice(first.index + first[0].length) : left);
    this.#sequences = new Sequences();
    this.#catchUp();
    const { active } = this.#term.buffer;
    this.#before = this.#mayGoOn() ? this.#markerAt(this.#lastPrompt().line) : null;
    this.#draw(`\x1b]8;;\x07${active.type === "alternate" ? "\x1b[?1049l" : ""}\x1b[!p`);
    // The new shell brings a prompt of its own, and two of them would look like a line that somebody left empty.
    const row = left.endsWith(`;${EMPTY}\x07`) ? (this.#prompt()?.line ?? -1) - this.#term.buffer.active.baseY : -1;
    if (row >= 0) this.#draw(`\x1b[${row + 1};1H\x1b[J`);
    if (this.#term.buffer.active.cursorX) this.#draw("\r\n");
    this.#calm();
    this.#term.resize(cols, rows);
  }

  /** The program that ran in the shell before this one is back and shows again what it had shown there. */
  goesOn() {
    this.#catchUp();
    const prompt = this.#before && this.#mayGoOn() ? this.#lastPrompt() : null;
    if (prompt) this.#goesOnAt = this.#markerAt(prompt.line);
  }

  /** For the disk, and for a session that is brought back: the picture with its size, without what is there a second time. */
  left() {
    const picture = this.take(ROWS_LEFT, this.#goesOnAt?.line > 0 ? [this.#before.isDisposed ? 0 : this.#before.line, this.#goesOnAt.line] : undefined);
    return picture && `\x1b]1337;TronSize;${picture.cols};${picture.rows}\x07${picture.text}${this.#isUntouched() ? `\x1b]1337;${EMPTY}\x07` : ""}`;
  }

  write(data) {
    const complete = this.#sequences.take(data);
    if (!complete || !this.#term) return;
    this.#waiting.push(complete);
    this.#length += complete.length;
    if (this.#length > MOST_WAITING) this.#catchUp();
    else this.#next ??= setImmediate(() => this.#readOn());
  }

  resize(cols, rows) {
    if (!Number.isInteger(cols) || !Number.isInteger(rows)) return;
    this.#catchUp();
    const size = sizeOf(cols, rows);
    this.#term?.resize(size.cols, size.rows);
  }

  /** Leaves the line that is being typed, like in the page. */
  clear() {
    this.#catchUp();
    this.#term?.clear();
  }

  /** Null when it could not be kept. `above` is how many rows are wanted from above the screen, and `without` some that are not. */
  take(above, without) {
    this.#catchUp();
    if (!this.#term) return null;
    const wanted = Number.isInteger(above) && above >= 0 ? above : ROWS_ABOVE;
    try {
      const { cols, rows } = this.#term;
      const marks = new Map();
      for (const { marker, x, words } of this.#marks) marks.set(marker.line, [...(marks.get(marker.line) ?? []), { x, words }]);
      return { text: pictureText(this.#term, marks, wanted, without) + this.#sequences.open, cols, rows };
    } catch (error) {
      this.#failed(error);
      return null;
    }
  }

  /** The last lines as plain text, the way somebody sees them. With `onlyOutput` just what the last command has printed. */
  read(count, onlyOutput = false) {
    this.#catchUp();
    if (!this.#term) return "";
    const { active } = this.#term.buffer;
    const marks = onlyOutput && active.type === "normal" ? [...this.#marks] : [];
    const start = marks.findLastIndex(({ words }) => words.startsWith("TronBlockStart"));
    const over = start < 0 ? undefined : marks.slice(start).find(({ words }) => words.startsWith("TronBlockEnd"));
    const from = Math.max(0, marks[start]?.marker.line ?? 0);
    return this.#lines(count, from, over ? over.marker.line - (over.x ? 0 : 1) : active.baseY + this.#term.rows - 1);
  }

  /** The last lines of those on the screen. What was erased can stand above it, as on Windows. */
  shows(count) {
    this.#catchUp();
    if (!this.#term) return "";
    const { baseY } = this.#term.buffer.active;
    return this.#lines(count, baseY, baseY + this.#term.rows - 1);
  }

  #lines(count, from, end) {
    const { active } = this.#term.buffer;
    const lines = [];
    while (end >= from && !active.getLine(end)?.translateToString(true).trim()) end--;
    for (let y = end, line = ""; y >= from && lines.length < count; y--) {
      const row = active.getLine(y);
      line = (row?.translateToString(!line) ?? "") + line;
      if (row?.isWrapped) continue;
      lines.unshift(line.trimEnd());
      line = "";
    }
    return lines.join("\n");
  }

  /** Whether the program in front takes several lines as one piece. */
  get takesPastes() {
    return !!this.#term?.modes.bracketedPasteMode;
  }

  dispose() {
    if (this.#next) clearImmediate(this.#next);
    this.#next = null;
    this.#waiting = [];
    this.#length = 0;
    this.#marks.clear();
    this.#term?.dispose();
    this.#term = null;
  }

  #readOn() {
    this.#next = null;
    for (const until = performance.now() + SLICE_MS; this.#waiting.length && performance.now() < until; ) this.#read();
    if (this.#waiting.length) this.#next = setImmediate(() => this.#readOn());
  }

  #catchUp() {
    while (this.#waiting.length) this.#read();
  }

  #read() {
    const text = this.#waiting.shift();
    this.#length -= text.length;
    this.#draw(text);
  }

  #draw(text) {
    try {
      this.#term._core._inputHandler.parse(text);
    } catch (error) {
      this.#term._core._inputHandler._parser.reset();
      this.#failed(error);
    }
  }

  /** The shells go on, and so does what comes after it. */
  #failed(error) {
    if (!this.#hasFailed) console.error("[Terminal] The picture of a terminal may be wrong:", error);
    this.#hasFailed = true;
  }

  /** The mark of the prompt that the shell waits at. */
  #prompt() {
    return this.#mayGoOn() ? null : this.#lastPrompt();
  }

  #lastPrompt = () => [...this.#marks].findLast(({ words }) => words === "TronPrompt")?.marker ?? null;

  /** Whether something was started at the last prompt. When it ends, the next prompt comes at once. */
  #mayGoOn() {
    const all = [...this.#marks];
    const prompt = all.findLastIndex(({ words }) => words === "TronPrompt");
    return prompt >= 0 && all.slice(prompt).some(({ words }) => words.startsWith("TronBlockStart"));
  }

  #markerAt(line) {
    const { baseY, cursorY } = this.#term.buffer.normal;
    return this.#term.registerMarker(line - baseY - cursorY);
  }

  #isUntouched() {
    const { active } = this.#term.buffer;
    const line = active.baseY + active.cursorY;
    const isBehind = this.#ready?.x === active.cursorX && this.#ready.marker?.line === line;
    return active.type === "normal" && isBehind && !!this.#prompt() && !active.getLine(line)?.getCell(active.cursorX)?.getChars().trim();
  }

  #mark(words) {
    if (words === EMPTY) return true;
    if (!MARKS.test(words)) return false;
    const [kind] = words.split(";");
    // Of these only the last one counts.
    if (kind === "TronPrompt" || kind === "TronBranch") for (const mark of this.#marks) if (mark.words.startsWith(kind)) mark.marker.dispose();
    if (kind === "TronBlockEnd" && this.#term.buffer.active.type === "normal") this.#calm();
    const marker = this.#term.registerMarker(0);
    if (!marker) return true;
    const mark = { marker, x: this.#term.buffer.active.cursorX, words };
    this.#marks.add(mark);
    marker.onDispose(() => this.#marks.delete(mark));
    return true;
  }

  /** A shell wants neither the mouse nor the focus. Programs that were ended leave both on, and the page does this too. */
  #calm() {
    const { coreMouseService, coreService } = this.#term._core;
    coreMouseService.activeProtocol = "NONE";
    coreMouseService.activeEncoding = "DEFAULT";
    coreService.decPrivateModes.sendFocus = false;
  }
}

/** What a session has left, for a page that shows it while no shell runs there. */
function pictureLeft(left) {
  const [, cols = 80, rows = 24] = SIZE.exec(left) ?? [];
  const picture = new Picture({ cols: Number(cols), rows: Number(rows) });
  picture.begin(left);
  const drawing = picture.take();
  picture.dispose();
  return drawing;
}

module.exports = { Picture, pictureLeft };
