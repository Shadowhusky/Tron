// A terminal written down as text. Whoever writes that text to an empty terminal of the same size has the same terminal.

/** How xterm keeps the look of a cell, see its `Constants.ts`: a colour in the lower bits, flags in the upper ones. */
const COLOUR = 0x3ffffff;
const MODE = 0x3000000;
const PROTECTED = 0x20000000;
/** There is more to the look: the kind and colour of the line below the letters, or a link. */
const HAS_MORE = 0x10000000;
const LINE = 0x1fffffff;
const UNDERLINED = 0x10000000;
/** Turned round, crossed out or with a line, also a cell without a letter can be seen. */
const SEEN_FG = 0x94000000;
const SEEN_BG = 0x40000000;
const CODES_FG = [[0x8000000, 1], [0x20000000, 5], [0x4000000, 7], [0x40000000, 8], [0x80000000, 9]];
const CODES_BG = [[0x8000000, 2], [0x4000000, 3], [0x40000000, 53]];

const CURSORS = { block: 1, underline: 3, bar: 5 };
const MICE = { X10: 9, VT200: 1000, DRAG: 1002, ANY: 1003 };
const ENCODINGS = { SGR: 1006, SGR_PIXELS: 1016 };

function colour(value, base) {
  const mode = value & MODE;
  const index = value & 0xff;
  if (!mode) return [];
  if (mode === 0x1000000) return [index < 8 ? base + index : base + 52 + index];
  if (mode === 0x2000000) return [base + 8, 5, index];
  return [base + 8, 2, (value >> 16) & 0xff, (value >> 8) & 0xff, index];
}

function styleCode(fg, bg, line) {
  const flags = [...CODES_FG.filter(([flag]) => fg & flag), ...CODES_BG.filter(([flag]) => bg & flag)].map(([, code]) => code);
  const kind = (line >> 26) & 7;
  const below = fg & UNDERLINED ? [kind > 1 ? `4:${kind}` : 4] : [];
  return `\x1b[${[0, ...flags, ...below, ...colour(fg, 30), ...colour(bg, 40), ...colour(line, 50)].join(";")}m`;
}

/**
 * `marks` has the sequences that Tron's shells have printed at rows of the normal screen, by the number of the row.
 * `above` is how many rows are wanted from above the screen, and `without` the first of some that are not, and the one behind them.
 */
function pictureText(term, marks, above, without = [0, 0]) {
  const { cols, rows, buffers, coreService, coreMouseService, _oscLinkService, _inputHandler } = term._core;
  const { normal, alt, active } = buffers;
  const cell = term.buffer.active.getNullCell();
  const styles = new Map([["0,0,0", "\x1b[m"]]);
  let text = "";
  /** What the next letter would look like, and where it would lead. */
  let worn = "0,0,0";
  let link = 0;

  /** The colour of the line can be set before there is a line. */
  const wear = (fg, bg, more) => {
    const line = more ? more._ext & LINE : 0;
    const plain = bg & ~PROTECTED & ~HAS_MORE;
    const style = `${fg},${plain},${line}`;
    if (style !== worn) {
      if (!styles.has(style)) styles.set(style, styleCode(fg, plain, line));
      text += styles.get(style);
      worn = style;
    }
    const next = more?.urlId ?? 0;
    if (next === link) return;
    link = next;
    const { id = "", uri = "" } = (next && _oscLinkService.getLinkData(next)) || {};
    text += `\x1b]8;${id && `id=${id}`};${uri}\x1b\\`;
  };
  const wearLikeCell = (line, x) => {
    const bg = line.getBg(x);
    wear(line.getFg(x), bg, bg & HAS_MORE ? line.loadCell(x, cell).extended : undefined);
  };
  const isEmpty = (line, x) => !line.hasContent(x) && line.getWidth(x) !== 0 && !(line.getFg(x) & SEEN_FG) && !(line.getBg(x) & SEEN_BG);
  /** Of a wide letter that was cut in two only a blank can be written down. */
  const isHalf = (line, x) => line.getWidth(x) === 2 && (x === cols - 1 || line.getWidth(x + 1) !== 0);
  const isAlike = (line, x, y) => line.getFg(x) === line.getFg(y) && line.getBg(x) === line.getBg(y) && !(line.getBg(x) & HAS_MORE);

  /** The last cell of a row where a wide letter did not fit. It gets the looks of that letter, which does it again. */
  const isLeftOver = (line, next) => {
    const x = cols - 1;
    return !line.hasContent(x) && line.getWidth(x) === 1 && next.getWidth(0) === 2 && line.getFg(x) === next.getFg(0) && line.getBg(x) === next.getBg(0);
  };

  const drawRow = (line, next, isWrapped) => {
    const goesOn = !!next?.isWrapped;
    const width = goesOn && isLeftOver(line, next) ? cols - 1 : cols;
    // A new row gets the background of the letter that did not fit in the one before.
    const isTinted = isWrapped && (line.getBg(0) & COLOUR) !== 0;
    for (let x = 0, end; x < width; x = end) {
      end = x + 1;
      if (!isEmpty(line, x)) {
        wearLikeCell(line, x);
        if (isHalf(line, x)) {
          text += " ";
          continue;
        }
        while (end < width && !isEmpty(line, end) && !isHalf(line, end) && (line.getWidth(end) === 0 || isAlike(line, x, end))) end++;
        text += line.translateToString(false, x, end);
        continue;
      }
      const bg = line.getBg(x) & COLOUR;
      while (end < width && isEmpty(line, end) && (line.getBg(end) & COLOUR) === bg) end++;
      // Only a full row goes on in the next one, and only a letter takes the cursor there.
      const isRest = end === width && !goesOn;
      const blanks = isRest ? Number(isWrapped && x === 0) : end - x;
      const hasColour = isRest && (bg !== 0 || isTinted);
      if (blanks || hasColour) wear(0, bg);
      text += " ".repeat(blanks) + (hasColour ? "\x1b[K" : "");
    }
  };

  const drawRows = (buffer, from, [gone, next] = [0, 0]) => {
    const last = buffer.ybase + rows - 1;
    for (let y = from, isFirstRow = true; y <= last; y++, isFirstRow = false) {
      if (y === gone) y = next;
      const line = buffer.lines.get(y);
      const isWrapped = !isFirstRow && line.isWrapped;
      if (!isFirstRow && !isWrapped) {
        wear(0, 0);
        text += "\r\n";
      }
      const here = (buffer === normal && marks.get(y)) || [];
      const isFirst = ({ x }) => !x && !isWrapped;
      for (const mark of here) if (isFirst(mark)) text += `\x1b]1337;${mark.words}\x07`;
      drawRow(line, y < last ? buffer.lines.get(y + 1) : null, isWrapped);
      for (const mark of here) if (!isFirst(mark)) text += `\x1b]1337;${mark.words}\x07`;
    }
    wear(0, 0);
  };

  /** Without some rows everything below them is further up. */
  let up = 0;
  const goTo = (y, x) => (text += `\x1b[${y + 1 - up};${x + 1}H`);
  /** The part that scrolls, the cursor that a program has put aside, and the cursor. */
  const place = ({ lines, scrollTop, scrollBottom, savedX, savedY, savedCurAttrData: { fg, bg }, ybase, x, y }, isOrigin) => {
    if (scrollTop !== 0 || scrollBottom !== rows - 1) text += `\x1b[${scrollTop + 1};${scrollBottom + 1}r`;
    if (savedX || savedY > ybase || fg || bg) {
      goTo(Math.max(0, savedY - ybase), Math.min(savedX, cols - 1));
      wear(fg, bg);
      text += "\x1b7";
    }
    if (isOrigin) text += "\x1b[?6h";
    const row = y - (isOrigin ? scrollTop : 0);
    if (x < cols) return goTo(row, x);
    // The cursor waits beside a full row. Only a letter in the last cell brings it there.
    const line = lines.get(ybase + y);
    const start = line.getWidth(cols - 1) === 0 ? cols - 2 : cols - 1;
    goTo(row, start);
    wearLikeCell(line, start);
    text += line.translateToString(false, start, cols);
  };

  let from = Math.max(0, normal.ybase - above);
  while (from < normal.ybase && normal.lines.get(from).isWrapped) from++;
  const [gone, next] = [Math.max(from, without[0]), without[1]];
  drawRows(normal, from, gone < next ? [gone, next] : undefined);
  up = Math.max(0, next - gone - (normal.ybase - from));
  if (active === alt) {
    place(normal, false);
    up = 0;
    wear(normal.savedCurAttrData.fg, normal.savedCurAttrData.bg);
    text += "\x1b[?1049h";
    wear(0, 0);
    text += "\x1b[2J\x1b[H";
    drawRows(alt, 0);
  }

  const { modes, decPrivateModes: is } = coreService;
  const mouse = [MICE[coreMouseService.activeProtocol], ENCODINGS[coreMouseService.activeEncoding]];
  const on = [is.applicationCursorKeys && 1, is.applicationKeypad && 66, is.reverseWraparound && 45, is.sendFocus && 1004, is.bracketedPasteMode && 2004, ...mouse];
  for (const mode of on) if (mode) text += `\x1b[?${mode}h`;
  if (coreService.isCursorHidden) text += "\x1b[?25l";
  if (is.cursorStyle) text += `\x1b[${CURSORS[is.cursorStyle] + (is.cursorBlink ? 0 : 1)} q`;
  place(active, is.origin);
  const { fg, bg, extended } = _inputHandler._curAttrData;
  wear(fg, bg, extended);
  // These change how text is written, so they come last.
  if (!is.wraparound) text += "\x1b[?7l";
  if (modes.insertMode) text += "\x1b[4h";
  if (is.synchronizedOutput) text += "\x1b[?2026h";
  return text;
}

module.exports = { pictureText };
