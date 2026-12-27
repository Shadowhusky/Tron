// What changed in a folder on a server. The git there compares, see `compare` in looker.py, and nothing in the project is
// touched. So there is nothing to undo over SSH, and there are no copies.
const { GitError, PLAIN, QUIET, isSafeName } = require("./git.cjs");
const { linesIn, sum, withContents } = require("./changesLines.cjs");
const { LEFT_OUT, NOTHING, TOO_LARGE, parseDiff } = require("./changesView.cjs");
const { Latest } = require("./latest.cjs");

const ABOUT = { quiet: QUIET, plain: PLAIN, leftOut: LEFT_OUT, nothing: NOTHING, tooLarge: TOO_LARGE };
/** A project that took too long is left alone for a while. */
const SLOW_MS = 10 * 60_000;
/** What the program there says when it could not do something. */
const WHY = ["missing", "slow", "big", "gone"];

class FarChanges {
  #disk;
  #slow = new Map();
  #latest = new Latest();

  constructor(disk) {
    this.#disk = disk;
  }

  async #compare(cwd, how) {
    const answer = await this.#latest.of(JSON.stringify([cwd, how]), () => this.#ask(() => this.#disk.compare({ ...ABOUT, cwd, against: "commit", ...how })));
    const end = answer.indexOf(10);
    const { unread, ...about } = JSON.parse(answer.toString("utf8", 0, end));
    if (unread) throw Object.assign(new GitError("gone"), { about });
    return { about, files: parseDiff(answer.subarray(end + 1)) };
  }

  async #ask(ask) {
    try {
      return await ask();
    } catch ({ why, message }) {
      throw new GitError(why ?? WHY.find((one) => one === message) ?? "failed", message);
    }
  }

  /** Branch and numbers for the head of a terminal, or null outside of a repository. */
  async summary(cwd) {
    const known = this.#slow.get(cwd);
    if (known?.until > Date.now()) return known.about;
    try {
      const { about: { top, branch }, files } = await this.#compare(cwd);
      this.#slow.delete(cwd);
      return { top, branch, ...sum(files) };
    } catch (error) {
      if (error.about) return { ...error.about, files: 0, added: 0, removed: 0, unread: true };
      if (error.why === "away") throw error;
      if (error.why === "slow" || error.why === "big") this.#slow.set(cwd, { until: Date.now() + SLOW_MS, about: null });
      return null;
    }
  }

  /** Files with their lines, since the last commit or against the main branch. */
  async read(cwd, { against = "commit", names } = {}) {
    if (against !== "commit" && against !== "main") throw new GitError("gone");
    let about;
    const files = await withContents(async (how) => {
      const read = await this.#compare(cwd, { against, ...how, wantsMain: true });
      about ??= read.about;
      return read.files;
    }, names);
    const { more, main } = about;
    return { ...sum(files), files, ...(more && { more }), ...(main && { main }) };
  }

  async lines(cwd, { path, start, count }) {
    if (!isSafeName(path)) throw new GitError("gone");
    return linesIn(await this.#ask(() => this.#disk.inside({ cwd, path, tooLarge: TOO_LARGE })), start, count);
  }

  /** Nothing is remembered of what a request did there. */
  begin = () => false;
  request = () => null;
  end = () => null;
  start() {}
  step() {}
  forget() {}
  copiesOf = () => [];
}

module.exports = { FarChanges };
