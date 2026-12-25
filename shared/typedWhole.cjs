// What somebody types for a session arrives whole or not at all, also while its connection only just comes back.
const { isAnswer } = require("./programSays.cjs");

/** Shorter pauses than this are part of typing a line. */
const BREATH_MS = 700;

class TypedWhole {
  #lostAt = new Map();

  /**
   * Whether these keys go on to the shell of a session. While there is none, or its connection is gone, they are lost, and
   * so is what follows in the same breath: of `cd old && rm -rf build` only the second half would arrive.
   */
  mayPass(id, shell, keys, now = Date.now()) {
    const isThere = !!shell && shell.connected !== false;
    // A terminal answers by itself, whatever somebody types.
    if (isAnswer(keys)) return isThere;
    if (isThere && !(now - this.#lostAt.get(id) < BREATH_MS)) {
      this.#lostAt.delete(id);
      return true;
    }
    this.#lostAt.set(id, now);
    return false;
  }
}

/** Programs take a Return that comes with a paste for a part of it. */
const RETURN_AFTER_MS = 300;

/**
 * Hands to the shells what was typed, one thing after the other. The Return behind a paste waits here, for whoever has
 * sent both may be gone by then: a phone that was put away. What is typed meanwhile comes behind it.
 */
class HandOver {
  #write;
  #waiting = new Map();

  constructor(write) {
    this.#write = write;
  }

  type(id, keys) {
    const waiting = !isAnswer(keys) && this.#waiting.get(id);
    if (waiting) return void waiting.push(keys);
    if (!keys.endsWith("\x1b[201~\r")) return this.#write(id, keys);
    this.#write(id, keys.slice(0, -1));
    this.#waiting.set(id, []);
    setTimeout(() => {
      const next = this.#waiting.get(id);
      this.#waiting.delete(id);
      this.#write(id, "\r");
      for (const one of next) this.type(id, one);
    }, RETURN_AFTER_MS);
  }
}

module.exports = { TypedWhole, HandOver, BREATH_MS, RETURN_AFTER_MS };
