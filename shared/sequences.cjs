// Where the control sequences in the output of a terminal end. A piece of output can stop anywhere.

/** A longer control string is a picture or copied text: nothing to read again. */
const LONGEST_STRING = 16_384;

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

/** Gives output on in pieces that never begin or end inside a control sequence. */
class Sequences {
  /** What is still arriving. Of a string that got too long only the first two characters: whoever gets them waits for its end. */
  open = "";
  /** Whether such a string is being left out. */
  skips = false;

  /** Returns everything that is complete now. */
  take(data) {
    let text = this.open + data;
    if (this.skips) {
      const rest = text.slice(2).match(text[1] === "]" ? /[\x07\x18\x1a]([^]*)|\x1b[^]*/ : /[\x18\x1a]([^]*)|\x1b[^]*/);
      if (!rest) return "";
      this.skips = false;
      text = rest[1] ?? rest[0];
    }
    const end = unfinishedAt(text);
    this.skips = text.length - end > LONGEST_STRING;
    this.open = text.slice(end, this.skips ? end + 2 : undefined);
    return text.slice(0, end);
  }
}

module.exports = { Sequences };
