// Makes a shell wait when it prints faster than the screens showing it can draw.

/** Characters a screen may be behind before the shell waits, and how close it gets before the shell goes on. */
const FAR_BEHIND = 100_000;
const CAUGHT_UP = 5_000;
/** A screen that says nothing for this long while the shell waits gets another round: a stuck page slows a shell, it never stops it. */
const SILENT_MS = 3_000;
/** After this many silent rounds in a row nobody is there any more. */
const ROUNDS = 3;
const LOOK_MS = 50;

/** A process that ended while it was paused still has output waiting, and node-pty drops it after 200 ms. */
function hasEnded(pid) {
  if (pid <= 0) return false; // SSH sessions have no process here and end only after their last output.
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}

class OutputBrake {
  #shell;
  #onGone;
  #screens = new Map();
  #sent = 0;
  #released = false;
  #looking = null;

  /** With `onGone` a screen that stays silent is given up. It is on the caller to cut its connection. */
  constructor(shell, onGone) {
    this.#shell = shell;
    this.#onGone = onGone;
  }

  get waiting() {
    return this.#looking !== null;
  }

  /** Counts output on its way to the screens and returns how much that makes in total. */
  add(length) {
    this.#sent += length;
    this.#decide();
    return this.#sent;
  }

  /** A screen has drawn everything up to `total`. Nobody waits for a screen that never says so, like an older Tron. */
  confirm(screen, total) {
    if (!Number.isFinite(total)) return;
    const drawn = Math.min(this.#sent, Math.max(total, this.#screens.get(screen)?.drawn ?? 0));
    this.#screens.set(screen, { drawn, heard: Date.now(), silent: 0 });
    this.#decide();
  }

  /** The page was loaded again or closed, or its connection is gone. */
  forget(screen) {
    if (this.#screens.delete(screen)) this.#decide();
  }

  /** The shell ends: whatever it still has to say comes out now. */
  release() {
    this.#released = true;
    this.#goOn();
  }

  #decide() {
    let behind = 0;
    for (const { drawn } of this.#screens.values()) behind = Math.max(behind, this.#sent - drawn);
    if (behind > FAR_BEHIND) this.#stop();
    else if (behind < CAUGHT_UP) this.#goOn();
  }

  #stop() {
    if (this.#looking || this.#released) return;
    this.#shell.pause();
    const since = Date.now();
    this.#looking = setInterval(() => this.#look(since), LOOK_MS);
  }

  #goOn() {
    if (!this.#looking) return;
    clearInterval(this.#looking);
    this.#looking = null;
    this.#shell.resume();
  }

  #look(since) {
    if (hasEnded(this.#shell.pid)) return this.release();
    const now = Date.now();
    for (const [name, screen] of this.#screens) {
      if (this.#sent - screen.drawn < CAUGHT_UP || now - Math.max(screen.heard, since) < SILENT_MS) continue;
      screen.drawn = this.#sent;
      if (!this.#onGone || ++screen.silent < ROUNDS) continue;
      this.#screens.delete(name);
      this.#onGone(name);
    }
    this.#decide();
  }
}

module.exports = { OutputBrake, FAR_BEHIND, CAUGHT_UP, SILENT_MS, ROUNDS };
