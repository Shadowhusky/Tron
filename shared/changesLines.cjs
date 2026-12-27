// How much of a change is shown at once, wherever it was read.
const { MB } = require("./git.cjs");

/** What is sent at once. The other files come when somebody opens them. */
const LINES = 30_000;
const SIZE = 4 * MB;
const LINES_OF_ONE = 100_000;

const sum = (files) => ({ files: files.length, added: files.reduce((n, file) => n + file.added, 0), removed: files.reduce((n, file) => n + file.removed, 0) });

/** Lines of a file, for the gaps between those that changed. */
const linesIn = (content, start, count) =>
  content.toString("utf8").split(/\r?\n/).slice(start - 1, start - 1 + Math.min(count, LINES)).map((line) => (line.length > 1000 ? `${line.slice(0, 1000)}…` : line));

/** Files with the lines of as many of them as fit. Those without `hunks` can be asked for one by one. */
async function withContents(diff, names) {
  const room = names ? { lines: LINES_OF_ONE, size: Infinity, one: LINES_OF_ONE } : { lines: LINES, size: SIZE, one: LINES / 3 };
  const fits = (file, size) => {
    const lines = file.added + file.removed;
    if (lines > room.one || lines > room.lines || size > room.size) return false;
    room.lines -= lines;
    room.size -= size;
    return true;
  };
  const all = await diff({ names, patch: true, limit: 2 * SIZE }).catch((error) => {
    if (error.why === "big") return null;
    throw error;
  });
  if (all) {
    for (const file of all) if (!fits(file, file.hunks.reduce((n, { lines }) => n + lines.reduce((m, line) => m + line.length, 0), 0))) file.hunks = null;
    return all;
  }
  const files = await diff({ names });
  let length = 0;
  const wanted = files
    .filter((file) => !file.binary && fits(file, 0))
    .flatMap((file) => (file.from ? [file.from, file.path] : [file.path]))
    .filter((name) => (length += name.length) < 20_000);
  const read = wanted.length ? await diff({ names: wanted, patch: true, limit: 2 * SIZE }).catch(() => []) : [];
  const lines = new Map(read.map((file) => [file.path, file.hunks]));
  return files.map((file) => ({ ...file, hunks: file.binary ? [] : (lines.get(file.path) ?? null) }));
}

module.exports = { linesIn, sum, withContents };
