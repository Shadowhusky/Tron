import type { IBufferRange, ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { findFiles, type Around, type Disk, type FileLink } from "./files";
import { findPages } from "./pages";
import { makeRow, type Row, type Spot, type Stretch } from "./rows";

interface Options {
  disk: Disk;
  /** Where paths in a row start from. */
  around: (row: number, rows: Row[], at: number) => Promise<Around>;
  openPage: (url: string, event: MouseEvent) => void;
  openFile: (link: FileLink, event: MouseEvent) => void;
}

/** So many rows above and below can have to do with a link. */
const ABOVE = 80;
const BELOW = 12;
/** For so long the files of a row that looks the same are the same. */
const FRESH_MS = 4_000;
const MOST_KNOWN = 200;

/** Reads the rows around one, and where the first of them stands. */
function readRows(term: Terminal, y: number): { rows: Row[]; top: number } {
  const buffer = term.buffer.active;
  const top = Math.max(0, y - ABOVE);
  const none = buffer.getNullCell();
  const rows: Row[] = [];
  for (let at = top; at < Math.min(buffer.length, y + BELOW + 1); at++) {
    const line = buffer.getLine(at);
    if (!line) break;
    const wraps = !!buffer.getLine(at + 1)?.isWrapped;
    const text = line.translateToString(false);
    // In most rows every cell has one letter.
    if (text.length === line.length && /^[\x20-\x7e]*$/.test(text)) {
      rows.push({ text, cells: Array.from(text, (_, i) => i), widths: Array.from(text, () => 1), wraps });
      continue;
    }
    const cells = Array.from({ length: line.length }, (_, x) => {
      const cell = line.getCell(x, none);
      return { chars: cell?.getChars() ?? "", width: cell?.getWidth() ?? 1 };
    });
    rows.push(makeRow(cells, wraps));
  }
  return { rows, top };
}

/** The cells of a link in each row that it stands in. What is beside them belongs to something else. */
function partsOf(rows: Row[], top: number, { spots }: Stretch): IBufferRange[] {
  return [...new Set(spots.map(({ row }) => row))].map((row) => {
    const own = spots.filter((spot) => spot.row === row);
    const [first, last] = [own[0].at, own.at(-1)!.at];
    const { cells, widths } = rows[row];
    return { start: { x: cells[first] + 1, y: top + row + 1 }, end: { x: cells[last] + widths[last], y: top + row + 1 } };
  });
}

interface Cell {
  x: number;
  y: number;
}
const holds = ({ start, end }: IBufferRange, x: number, y: number) => y === start.y && x >= start.x && x <= end.x;

/** Links pages at once, and files as soon as the computer that has them says that they are there. */
export function provideLinks(term: Terminal, { disk, around, openPage, openFile }: Options) {
  const known = new Map<string, { at: number; links: Promise<FileLink[]> }>();
  const pagesIn = (y: number) => {
    const { rows, top } = readRows(term, y);
    return { rows, top, pages: findPages(rows, y - top, term.cols) };
  };

  const filesIn = async (y: number): Promise<ILink[]> => {
    const { rows, top, pages } = pagesIn(y);
    const row = y - top;
    if (!/\S/.test(rows[row]?.text ?? "")) return [];
    const where = await around(y, rows, row);
    const key = JSON.stringify([where, rows.slice(Math.max(0, row - 8), row + 9).map(({ text }) => text.trimEnd()), row]);
    let found = known.get(key);
    if (!found || Date.now() - found.at > FRESH_MS) {
      const taken = new Set(pages.flatMap(({ spots }) => spots.map(({ row, at }) => `${row}:${at}`)));
      const isTaken = ({ row, at }: Spot) => taken.has(`${row}:${at}`);
      const links = findFiles(rows, row, where, disk, isTaken).catch(() => {
        // The computer did not answer. That says nothing about the next time.
        known.delete(key);
        return [];
      });
      found = { at: Date.now(), links };
      known.delete(key);
      known.set(key, found);
      if (known.size > MOST_KNOWN) known.delete(known.keys().next().value!);
    }
    return (await found.links).map((link) => linkFor(partsOf(rows, top, link), y + 1, link.path, (event) => openFile(link, event)));
  };

  const screen = () => term.element?.querySelector<HTMLElement>(".xterm-screen");
  let marks: HTMLElement | null = null;
  /** xterm would draw one line from the first letter to the last, also below an indent and through the next column. */
  const mark = (parts: IBufferRange[]) => {
    marks?.remove();
    marks = Object.assign(document.createElement("div"), { className: "link-marks" });
    const { cols, rows } = term;
    for (const { start, end } of parts) {
      const part = marks.appendChild(document.createElement("i"));
      Object.assign(part.style, { left: `${((start.x - 1) / cols) * 100}%`, width: `${((end.x - start.x + 1) / cols) * 100}%`, top: `${((start.y - 1 - term.buffer.active.viewportY) / rows) * 100}%`, height: `${100 / rows}%` });
    }
    screen()?.append(marks);
  };
  const linkFor = (parts: IBufferRange[], line: number, text: string, activate: (event: MouseEvent) => void): ILink => ({
    range: parts.find(({ start }) => start.y === line)!,
    text,
    activate,
    decorations: { pointerCursor: true, underline: false },
    hover: () => mark(parts),
    leave: () => marks?.remove(),
  });

  let asked = 0;
  /** The row that is asked about, or the answer. */
  let current: { line: number; links?: ILink[]; at: number } = { line: -1, at: 0 };
  let mouse: MouseEvent | null = null;
  /** A press that came before the answer. */
  let press: (Cell & { event: MouseEvent }) | null = null;
  const pageLinks = (line: number) => {
    const { rows, top, pages } = pagesIn(line - 1);
    return pages.map((link) => linkFor(partsOf(rows, top, link), line, link.url, (event) => openPage(link.url, event)));
  };
  /** Tells whether there was one. */
  const follow = ({ x, y, event }: Cell & { event: MouseEvent }) => {
    const link = [...pageLinks(y), ...(current.links ?? [])].find(({ range }) => holds(range, x, y));
    link?.activate(event, "");
    return !!link;
  };

  const pages: ILinkProvider = {
    provideLinks(line, callback) {
      const links = pageLinks(line);
      callback(links.length ? links : undefined);
    },
  };
  const files: ILinkProvider = {
    provideLinks(line, callback) {
      const mine = ++asked;
      const from = mouse && cellAt(mouse).x;
      current = { line, at: 0 };
      void filesIn(line - 1).then((links) => {
        // xterm would take a late answer for one about the row that the mouse is in now.
        if (mine !== asked) return;
        current = { line, links, at: performance.now() };
        callback(links.length ? links : undefined);
        const early = press;
        press = null;
        if (early?.y === line) follow(early);
        else if (mouse && links.length && cellAt(mouse).x !== from) lookAgain(mouse);
      });
    },
  };

  /** xterm looks for a link only when the mouse gets to another cell, and it may have come to rest before the answer. */
  const lookAgain = ({ clientX, clientY }: MouseEvent) => {
    const box = screen()!.getBoundingClientRect();
    const aside = (clientX > (box.left + box.right) / 2 ? -1 : 1) * (box.width / term.cols);
    for (const x of [clientX + aside, clientX]) screen()!.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY }));
  };
  const cellAt = ({ clientX, clientY }: MouseEvent): Cell => {
    const box = screen()!.getBoundingClientRect();
    return { x: Math.floor(((clientX - box.left) / box.width) * term.cols) + 1, y: Math.floor(((clientY - box.top) / box.height) * term.rows) + 1 + term.buffer.active.viewportY };
  };

  const stop = new AbortController();
  const providers = [term.registerLinkProvider(pages), term.registerLinkProvider(files)];
  return {
    /** Call it once the terminal is in the page. */
    listen() {
      // Before xterm hears of it: it asks at once, and the answer may be known already.
      const on = (type: "mousemove" | "mouseleave" | "mousedown" | "mouseup", run: (event: MouseEvent) => void) => screen()?.addEventListener(type, run, { signal: stop.signal, capture: type !== "mouseup" });
      let down = { x: -1, y: -1, at: 0 };
      on("mousemove", (event) => event.isTrusted && (mouse = event));
      on("mouseleave", () => (mouse = null));
      on("mousedown", (event) => (down = { ...cellAt(event), at: performance.now() }));
      // A tap, or somebody who is faster than the answer. xterm follows only a link that it knew when the button went
      // down, and it knows none, not even one of a page, before everybody has answered.
      on("mouseup", (event) => {
        const { x, y } = cellAt(event);
        if (event.button || x !== down.x || y !== down.y || y !== current.line || term.hasSelection()) return;
        if (current.links && current.at <= down.at) return;
        if (!follow({ x, y, event }) && !current.links) press = { x, y, event };
      });
    },
    dispose() {
      stop.abort();
      marks?.remove();
      providers.forEach((provider) => provider.dispose());
    },
  };
}
