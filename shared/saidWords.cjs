// Where somebody has said some words last in a conversation. Its file can have gigabytes, and nearly all of that is
// pictures and what programs have printed. So the beginning of each line has to tell first whether somebody speaks there.
const fs = require("node:fs");
const { cutAround, withoutMarks } = require("./saidShort.cjs");

const PIECE = 4 * 1024 * 1024;
/** Nobody says that much at once. A longer line has a picture in it, or an output. */
const LONGEST = 512 * 1024;
/** So much of a line tells whose it is, and so much what it brings. */
const BEGINNING = 160;
const HEAD = 2048;
const NEW_LINE = 10;

const quoted = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
const asBytes = (letter) => quoted(Buffer.from(letter).toString("latin1"));
/** Finds a word as JSON writes it, in large letters and small ones, among bytes that are read as Latin-1. */
function patternOf(word) {
  const letters = [...JSON.stringify(word).slice(1, -1)].map((letter) =>
    letter < "\x80" ? quoted(letter) : `(?:${[...new Set([letter, letter.toLowerCase(), letter.toUpperCase()])].map(asBytes).join("|")})`);
  return new RegExp(letters.join(""), "i");
}

function saidWith(words, said) {
  for (const { says, asks, adds = asks } of said) {
    const text = says ?? adds?.text ?? "";
    const isIn = (text) => words.every((word) => text.toLowerCase().includes(word));
    const plain = isIn(text) && withoutMarks(text);
    if (plain !== false) return cutAround(isIn(plain) ? plain : text, words);
  }
  return null;
}

/** Where each line begins, and where the one after the last would. Half a line at the end is none. */
function linesOf(bytes, first) {
  const starts = [first];
  for (let end = bytes.indexOf(NEW_LINE, first); end >= 0; end = bytes.indexOf(NEW_LINE, end + 1)) starts.push(end + 1);
  return starts;
}

const buffer = Buffer.allocUnsafeSlow(PIECE);
/**
 * The last thing that somebody has said there with all these words, cut around them, and where its line begins. The words
 * have small letters. `known` is what the last look at this file has come to know: where somebody speaks between two
 * places, the last line first. Everything else in it is never read again. A look that `isOver` halfway keeps what it has.
 */
function lastWith(words, file, { isOfUse, isSpoken, readLine }, known, isOver = () => false) {
  const pattern = patternOf(words.reduce((a, b) => (b.length > a.length ? b : a)));
  const handle = fs.openSync(file, "r");
  const read = (from, to) => buffer.subarray(0, fs.readSync(handle, buffer, 0, to - from, from));
  const lookAt = (bytes, place) => {
    if (!pattern.test(bytes.toString("latin1"))) return null;
    try {
      const said = saidWith(words, readLine(bytes.toString("utf8")));
      return said && { said, place };
    } catch {
      return null; // a new version writes something in another way
    }
  };
  /** Reads from `end` back to `start`, notes the lines in which somebody speaks, and stops at the words. */
  const goBack = (start, end, lines) => {
    let from = end;
    let to = start;
    while (from > start && !isOver()) {
      const at = Math.max(start, from - PIECE);
      const bytes = read(at, from);
      const first = at > start ? bytes.indexOf(NEW_LINE) + 1 : 0;
      // Inside of a line that is longer than a piece. What stands before it is read next.
      if (at > start && (!first || first === bytes.length)) {
        from = at;
        continue;
      }
      const starts = linesOf(bytes, first);
      if (to === start) to = at + starts.at(-1);
      for (let i = starts.length - 2; i >= 0; i--) {
        const [begins, ends] = [starts[i], starts[i + 1] - 1];
        if (ends - begins > LONGEST || !isOfUse(bytes.toString("latin1", begins, Math.min(ends, begins + BEGINNING)))) continue;
        if (!isSpoken(bytes.toString("latin1", begins, Math.min(ends, begins + HEAD)))) continue;
        lines.push(at + begins, at + ends);
        const found = lookAt(bytes.subarray(begins, ends), at + begins);
        if (found) return { from: at + begins, to, found };
      }
      from = at + first;
    }
    return { from, to, found: null };
  };

  try {
    const { size, ino } = fs.fstatSync(handle);
    // Codex writes some of its files anew.
    const was = known?.ino === ino && known.to <= size ? known : { ino, from: 0, to: 0, lines: [] };
    const more = [];
    const since = goBack(was.to, size, more);
    if (!was.to) return { found: since.found, known: { ino, from: since.from, to: since.to, lines: more } };
    if (since.found || since.from > was.to) return { found: since.found, known: was };
    const now = { ino, from: was.from, to: since.to, lines: more.concat(was.lines) };
    for (let i = more.length; i < now.lines.length && !isOver(); i += 2) {
      const [begins, ends] = [now.lines[i], now.lines[i + 1]];
      const found = lookAt(read(begins, ends), begins);
      if (found) return { found, known: now };
    }
    const { from, found } = goBack(0, was.from, now.lines);
    return { found, known: { ...now, from } };
  } finally {
    fs.closeSync(handle);
  }
}

module.exports = { lastWith };
