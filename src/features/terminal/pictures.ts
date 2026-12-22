import type { Terminal } from "@xterm/xterm";

/** What one terminal keeps of its pictures, in MB. A larger picture is not shown. */
const KEEP_MB = 32;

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

type OscHandler = {
  start(): void;
  put(data: Uint32Array, start: number, end: number): void;
  end(success: boolean): boolean | Promise<boolean>;
};
type Inside = {
  _handlers: Map<string, unknown>;
  _xtermGraphicsAttributes(params: (number | number[])[]): boolean;
};

let addonModule: Promise<typeof import("@xterm/addon-image")> | null = null;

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

/** The addon would take every OSC 1337 for itself, Tron's own marks too. */
function onlyPictures(iip: OscHandler) {
  const start = iip.start.bind(iip);
  const put = iip.put.bind(iip);
  const end = iip.end.bind(iip);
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
    if (head === "File=") return end(success);
    end(false);
    return false;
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
      const { ImageAddon } = await (addonModule ??= import("@xterm/addon-image"));
      if (disposed) return;
      const addon = new ImageAddon({ storageLimit: KEEP_MB, pixelLimit: (KEEP_MB * 1_000_000) / 4 });
      term.loadAddon(addon);
      inside = addon as unknown as Inside;
      const iip = inside._handlers.get("iip") as OscHandler | undefined;
      if (iip) onlyPictures(iip);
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
