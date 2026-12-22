// Search and replace in a file, for a model that quotes what it has read: it writes straight quotes where the file
// has curly ones, and plain spaces and line ends. Those match too, and the new text gets the quotes of the old one.
// Used by the Electron main process and by the web host.

/** Every sign stays one sign, only a line end of two becomes one. */
const plain = (text) =>
  text
    .replace(/\r\n/g, "\n")
    .replace(/[“”‟″❝❞＂]/g, '"')
    .replace(/[‘’‚‛′❛❜＇]/g, "'")
    .replace(/[\u00A0\u2007\u202F]/g, " ");

function placesOf(needle, text) {
  const places = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) places.push([at, at + needle.length]);
  return places;
}

/** The same places in the original text, where a line end may take two signs. */
function inOriginal(text, places) {
  let more = 0;
  let next = text.indexOf("\r\n");
  const original = (at) => {
    for (; next >= 0 && next - more < at; next = text.indexOf("\r\n", next + 2)) more++;
    return at + more;
  };
  return places.map(([from, to]) => [original(from), original(to)]);
}

function linesAt(text, places) {
  let line = 1;
  let next = text.indexOf("\n");
  return places.map(([from]) => {
    for (; next >= 0 && next < from; next = text.indexOf("\n", next + 1)) line++;
    return line;
  });
}

function quotedLike(old, text) {
  let opens = false;
  const turn = (open, close) => ((opens = !opens) ? open : close);
  if (/[“”]/.test(old)) text = text.replace(/"/g, () => turn("“", "”"));
  opens = false;
  if (/[‘’]/.test(old)) text = text.replace(/(\p{L})'(?=\p{L})|'/gu, (_, letter) => (letter ? `${letter}’` : turn("‘", "’")));
  return text;
}

/** The new text, how many places changed and in which lines they were. Null when nothing matches. */
function applyEdit(text, search, replace) {
  if (!search) return null;
  const exact = placesOf(search, text);
  const places = exact.length ? exact : inOriginal(text, placesOf(plain(search), plain(text)));
  if (!places.length) return null;
  const windows = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
  let content = "";
  let end = 0;
  for (const [from, to] of places) {
    const put = exact.length ? replace : quotedLike(text.slice(from, to), replace);
    content += text.slice(end, from) + (windows ? put.replace(/\r?\n/g, "\r\n") : put);
    end = to;
  }
  return { content: content + text.slice(end), replacements: places.length, lines: linesAt(text, places) };
}

/** Where a text that does not match was probably meant: its first line that says something is there once. */
function nearest(text, search) {
  const lines = text.split(/\r?\n/);
  const wanted = plain(search).split("\n").map((line) => line.trim());
  const from = wanted.findIndex((line) => line.length > 3);
  if (from < 0) return null;
  const places = lines.flatMap((line, i) => (plain(line).trim() === wanted[from] ? [i] : []));
  if (places.length !== 1) return null;
  const first = Math.max(0, places[0] - from);
  return { line: first + 1, text: lines.slice(first, first + Math.min(wanted.length, 30)).join("\n") };
}

module.exports = { applyEdit, nearest };
