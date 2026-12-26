import type { Terminal } from "@xterm/xterm";
import { fetchOnce } from "../../services/parts";

/** What one terminal keeps of its pictures, in MB. */
const KEEP_MB = 32;
/** What one picture may take on screen. A larger one is made smaller, or not shown if it is a sixel. */
const SHOWN_PIXELS = (KEEP_MB * 1_000_000) / 4;
/** A photo from a phone at full size has 48 million pixels. */
const LARGEST_PHOTO = 50_000_000;
/** xterm's flag for dim text. */
const DIM = 0x8000000;

/** xterm's answer to DA1 with pictures: a VT220 that shows sixel. */
const SHOWS_SIXEL = "\x1b[?62;4;9;22c";

// eslint-disable-next-line no-control-regex
const PICTURE = /\x1bP[0-9;]*q|\x1b\]1337;File=/;
/** xterm picks the handler of a sequence at its `q` or at the `;` after 1337, so output may not end before that. */
// eslint-disable-next-line no-control-regex
const PICTURE_STARTS = /\x1b(?:P[0-9;]*|\]1337;(?:F(?:i(?:le?)?)?)?)$/;
const EDGE = 16;

/** Whether `data`, after output that ended with `before`, starts a picture or may end inside the start of one. */
export function startsPicture(before: string, data: string) {
  return PICTURE.test(data) || PICTURE.test(before + data.slice(0, EDGE)) || PICTURE_STARTS.test(data.slice(-EDGE));
}

type IipHandler = {
  start(): void;
  put(data: Uint32Array, start: number, end: number): void;
  end(success: boolean): boolean | Promise<boolean>;
  _resize(width: number, height: number): [number, number];
  _opts: { pixelLimit: number; iipSizeLimit: number };
  _header: { inline: number; size: number };
  _metrics: { mime: string };
};
type Attributes = { bg: number; clone(): Attributes };
type Printer = { print(data: Uint32Array, start: number, end: number): void; _curAttrData: Attributes };
type Inside = {
  _handlers: Map<string, unknown>;
  _xtermGraphicsAttributes(params: (number | number[])[]): boolean;
};

const fetchAddon = fetchOnce(() => import("@xterm/addon-image"));

/** Not slowed down in a hidden window, unlike timers. */
const nextTask = () =>
  new Promise<void>((done) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      done();
    };
    channel.port2.postMessage(null);
  });

/** One dim line where the cursor is, in the middle of the program's output. */
function printQuietly(term: Terminal, text: string) {
  const printer = (term as unknown as { _core?: { _inputHandler?: Printer } })._core?._inputHandler;
  const attributes = printer?._curAttrData;
  if (!printer?.print || !attributes?.clone) return;
  const dim = attributes.clone();
  dim.bg |= DIM;
  printer._curAttrData = dim;
  const codes = Uint32Array.from(text, (char) => char.codePointAt(0)!);
  printer.print(codes, 0, codes.length);
  printer._curAttrData = attributes;
}

/**
 * The addon would take every OSC 1337 for itself, Tron's own marks too, would leave out a photo from a phone and
 * would say nothing about a picture it does not show.
 */
function onlyPictures(term: Terminal, iip: IipHandler) {
  const start = iip.start.bind(iip);
  const put = iip.put.bind(iip);
  const end = iip.end.bind(iip);
  const resize = iip._resize.bind(iip);
  iip._opts = { ...iip._opts, pixelLimit: LARGEST_PHOTO };
  iip._resize = (width, height) => {
    const [w, h] = resize(width, height);
    const scale = Math.min(1, Math.sqrt(SHOWN_PIXELS / (w * h)));
    return [w * scale, h * scale];
  };
  let head = "";
  iip.start = () => {
    head = "";
    start();
  };
  iip.put = (data, from, to) => {
    for (let i = from; i < to && head.length < 5; i++) head += String.fromCharCode(data[i]);
    put(data, from, to);
  };
  iip.end = (success) => {
    if (head !== "File=") {
      end(false);
      return false;
    }
    const shown = end(success);
    if (shown === true && success && iip._header.inline) {
      const tooLarge = iip._metrics.mime !== "unsupported" || iip._header.size > iip._opts.iipSizeLimit;
      printQuietly(term, tooLarge ? "[picture too large to show]" : "[picture not shown: PNG, JPEG and GIF only]");
    }
    return shown;
  };
}

/**
 * Sixel and iTerm pictures. The addon that draws them comes with the first picture, or with the first question about
 * them, and output waits for it. Until then the terminal already says that it shows pictures, so that programs send them.
 */
export function createPictureGate(term: Terminal) {
  let state: "waiting" | "loading" | "ready" | "failed" = "waiting";
  let loading: Promise<void> | null = null;
  let inside: Inside | null = null;
  let held: (() => void)[] = [];
  let tail = "";
  let disposed = false;

  const prepare = async () => {
    state = "loading";
    try {
      const { ImageAddon } = await fetchAddon();
      if (disposed) return;
      const addon = new ImageAddon({ storageLimit: KEEP_MB, pixelLimit: SHOWN_PIXELS });
      term.loadAddon(addon);
      inside = addon as unknown as Inside;
      const iip = inside._handlers.get("iip") as IipHandler | undefined;
      if (iip) onlyPictures(term, iip);
      // The sixel decoder starts on its own, and a picture before it is lost.
      const sixel = inside._handlers.get("sixel") as { _dec?: unknown } | undefined;
      for (const until = performance.now() + 2000; sixel && !sixel._dec && performance.now() < until; ) await nextTask();
      state = "ready";
    } catch (error) {
      console.warn("[Terminal] Pictures are not available:", error);
      state = "failed";
    }
    if (disposed) return;
    const writes = held;
    held = [];
    for (const write of writes) write();
  };
  const load = () => (loading ??= prepare());

  term.options.windowOptions = {
    ...term.options.windowOptions,
    getWinSizePixels: true,
    getCellSizePixels: true,
    getWinSizeChars: true,
  };
  const handlers = [
    term.parser.registerCsiHandler({ final: "c" }, (params) => {
      if (state === "failed") return false;
      if (!params[0]) term.input(SHOWS_SIXEL, false);
      return true;
    }),
    term.parser.registerCsiHandler({ prefix: "?", final: "S" }, async (params) => {
      await load();
      return inside?._xtermGraphicsAttributes(params) ?? false;
    }),
  ];

  return {
    /** Calls `write` now, or once pictures can be shown. */
    write(data: string, write: () => void) {
      if (state === "waiting") {
        if (startsPicture(tail, data)) void load();
        tail = data.slice(-EDGE);
      }
      if (state === "loading") held.push(write);
      else write();
    },
    dispose() {
      disposed = true;
      held = [];
      for (const handler of handlers) handler.dispose();
    },
  };
}
