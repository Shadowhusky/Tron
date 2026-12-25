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

module.exports = { TypedWhole, BREATH_MS };
