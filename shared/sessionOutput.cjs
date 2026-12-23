// What a shell prints, on its way to the screens.
//
// Shells hand their output over 1 KB at a time. The pieces of one screen update follow each other within a
// millisecond, so they are sent together: the page draws one message much faster than thirty, and never half an update.
const { drawableHistory, endsInsideSentinel, stripSentinels } = require("./execOutput.cjs");
const { OutputBrake } = require("./outputBrake.cjs");
const { ProgramSays } = require("./programSays.cjs");

/** How long to wait for the next piece, and how long a piece waits at most. */
const UPDATE = { quiet: 2, latest: 8 };
/** The marker behind an agent's command has to be complete before it can be taken out. */
const MARKER = { quiet: 8, latest: 50 };
const UNFINISHED_MARKER_MS = 25;
const MOST_TRIES = 3;
const LARGE = 32_768;
/** The answer to a key press. It goes out at once. */
const ECHO = /^[^\x1b]{1,16}$/;

class SessionOutput {
  openedAt = Date.now();
  /** When the shell printed last, or 0. */
  printedAt = 0;
  says = new ProgramSays();
  #send;
  #held = "";
  #heldSince = 0;
  #sentAt = 0;
  #total = 0;
  #timer = null;
  #hidesMarkers = false;
  #tries = 0;

  /** `send(data, at)`: `at` counts everything the shell has printed up to the end of `data`. Screens confirm with it what they have drawn. */
  constructor(shell, send, onGone) {
    this.brake = new OutputBrake(shell, onGone);
    this.#send = send;
  }

  /** How much the shell has printed. */
  get total() {
    return this.#total;
  }

  push(data) {
    const now = Date.now();
    this.printedAt = now;
    if (!this.#held) this.#heldSince = now;
    this.#held += data;
    this.#total = this.brake.add(data.length);

    if (this.#held.length >= LARGE || this.brake.waiting) return this.flush();
    if (!this.#hidesMarkers && now - this.#sentAt > UPDATE.latest && ECHO.test(this.#held)) return this.flush();
    const { quiet, latest } = this.#hidesMarkers ? MARKER : UPDATE;
    this.#flushIn(Math.max(0, Math.min(quiet, this.#heldSince + latest - now)));
  }

  /** Sends what is held, unless it stops inside a marker. */
  flush() {
    if (this.#hidesMarkers && this.#tries < MOST_TRIES && endsInsideSentinel(this.#held)) {
      this.#tries++;
      return this.#flushIn(UNFINISHED_MARKER_MS);
    }
    this.#flushAll();
  }

  /** While an agent's command runs, the marker that Tron adds to it is taken out. */
  hideMarkers(on) {
    this.#flushAll();
    this.#hidesMarkers = on;
  }

  /** The shell has ended or is about to: nothing waits any more, and nothing is left behind. */
  end() {
    this.brake.release();
    this.#flushAll();
  }

  #flushIn(ms) {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), ms);
  }

  #flushAll() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#tries = 0;
    if (!this.#held) return;
    const data = this.#hidesMarkers ? stripSentinels(this.#held) : this.#held;
    this.#held = "";
    this.#sentAt = Date.now();
    if (data) this.#send(data, this.#total);
  }
}

/** What a page draws when it opens a terminal. What is held goes out first: nothing in it may arrive again afterwards. */
function historyToDraw(output, text) {
  output?.flush();
  return drawableHistory(text) + (output?.says.note() ?? "");
}

/** What a page has not got since `at` (see `send`), and how far that goes. Null when not all of it was kept. Without `at` only how far. */
function missedSince(output, histories, id, at) {
  if (!output) return null;
  output.flush();
  if (at === null) return { data: "", at: output.total };
  if (!Number.isSafeInteger(at) || at < 0) return null;
  const count = output.total - at;
  const data = count < 0 ? null : histories.last(id, count);
  return data === null ? null : { data: stripSentinels(data), at: output.total };
}

/** What a terminal says at the end of its shell. One that ends right away often could not start where it was told to. */
function lastWords({ code, startedAt, folder }) {
  if (!code) return "\r\n\x1b[2m[Process exited]\x1b[0m\r\n";
  if (Date.now() - startedAt >= 3000) return `\r\n\x1b[31m[Process exited with code ${code}]\x1b[0m\r\n`;
  return `\r\n\x1b[31m[The shell ended right away with code ${code}]\x1b[0m\r\nIt was started in ${folder}\r\n`;
}

module.exports = { SessionOutput, historyToDraw, missedSince, lastWords };
