import type { Terminal } from "@xterm/xterm";

type Size = { width: number; height: number };
type WidthCache = { _measureElements: HTMLElement[]; _measure(text: string, variant: number): number; clear(): void };
type Core = {
  _renderService?: { _renderer?: { value?: { _widthCache?: WidthCache } } };
  _charSizeService?: { measure(): void; onCharSizeChange(listener: () => void): { dispose(): void }; _measureStrategy?: { measure(): Readonly<Size> } };
  _coreBrowserService?: { dpr: number };
};

/** The width that both renderers draw at `dpr`. WebGL rounds a fraction down, and `n / dpr * dpr` can come out just below `n`. */
export function wholePixels(width: number, dpr: number) {
  const pixels = Math.max(1, Math.round(width * dpr));
  const exact = pixels / dpr;
  return Math.floor(exact * dpr) === pixels ? exact : (pixels + 1e-6) / dpr;
}

/**
 * The line height that puts the page's letters where WebGL draws them in a row. All in device pixels: the height of the
 * letters' box and of the row, how far the font goes below its baseline, and where the page puts the baseline by itself.
 */
export function letterLine(letter: number, row: number, depth: number, baseline: number) {
  const above = Math.round((row - letter) / 2);
  const drawn = above + letter - Math.floor(depth);
  // The page would cut off what goes below the row.
  return row + 2 * (Math.min(drawn, row - depth) - baseline);
}

let canvas: CanvasRenderingContext2D | null = null;

/** How far a font goes below its baseline when it is drawn on a canvas, as WebGL's letters are. */
function depthOf(font: string) {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas) return 0;
  canvas.font = font;
  return Math.abs(canvas.measureText("W").ideographicBaseline);
}

const REPEAT = 32;

/** How wide the page draws a character, in fractions of a pixel. `ruler` is measured without the zoom of an animation. */
function exactWidth(ruler: HTMLElement, text: string) {
  ruler.textContent = text.repeat(REPEAT);
  return (parseFloat(getComputedStyle(ruler).width) || 0) / REPEAT;
}

/** Where the page puts the baseline in a line that is `line` pixels high. */
function baselineIn(ruler: HTMLElement, line: number) {
  ruler.style.lineHeight = `${line}px`;
  ruler.textContent = "W";
  // An empty box stands on the baseline.
  const foot = document.createElement("i");
  foot.style.display = "inline-block";
  ruler.append(foot);
  const box = ruler.getBoundingClientRect();
  // An animation may zoom both.
  return ((foot.getBoundingClientRect().bottom - box.top) / box.height) * line;
}

/** xterm measures 32 letters in whole pixels. What that is off by adds up to several pixels along a wide row. */
function measureExactly(cache: WidthCache) {
  Object.getPrototypeOf(cache)._measure = function (this: WidthCache, text: string, variant: number) {
    return exactWidth(this._measureElements[variant], text);
  };
}

/**
 * WebGL draws a character on whole device pixels and drops the fraction of its width, the DOM renderer keeps it. With the
 * width rounded for both, a terminal keeps its columns and every letter its place when it changes renderer. What the page
 * needs to put letters into cells is in `--letter-spacing` and `--letter-line`, see terminal.css. `onSize` hears when a
 * cell gets another size later, for then other numbers of columns and rows fit.
 */
export function alignCells(term: Terminal, onSize: () => void) {
  const core = (term as unknown as { _core?: Core })._core;
  const service = core?._charSizeService;
  const strategy = service?._measureStrategy;
  const browser = core?._coreBrowserService;
  const widths = core?._renderService?._renderer?.value?._widthCache;
  if (widths) measureExactly(widths);
  if (!service || !strategy || !browser) return () => {};
  // On Linux a letter in the page is not as wide as on the canvas that xterm measures with.
  const ruler = document.createElement("span");
  ruler.className = "xterm-char-measure-element";
  ruler.ariaHidden = "true";
  term.element?.append(ruler);
  const measure = strategy.measure.bind(strategy);
  strategy.measure = () => {
    const { width, height } = measure();
    const { dpr } = browser;
    const cell = wholePixels(width, dpr);
    const { fontSize = 13, fontFamily = "monospace", lineHeight = 1 } = term.options;
    ruler.style.font = `${fontSize}px ${fontFamily}`;
    term.element?.style.setProperty("--letter-spacing", `${cell - exactWidth(ruler, "W")}px`);
    const letter = Math.ceil(height * dpr);
    const row = Math.floor(letter * lineHeight);
    const line = letterLine(letter, row, depthOf(`${fontSize * dpr}px ${fontFamily}`), baselineIn(ruler, row / dpr) * dpr) / dpr;
    if (line > 0) term.element?.style.setProperty("--letter-line", `${line}px`);
    return { width: cell, height };
  };
  service.measure();
  // On another display WebGL still counts with the pixels of the one before when it hears this.
  const change = service.onCharSizeChange(() => queueMicrotask(onSize));
  // A font that has just arrived draws other letters than the one that stood in for it.
  const fontsChanged = () => {
    core._renderService?._renderer?.value?._widthCache?.clear();
    service.measure();
    term.clearTextureAtlas();
  };
  document.fonts.addEventListener("loadingdone", fontsChanged);
  return () => {
    change.dispose();
    document.fonts.removeEventListener("loadingdone", fontsChanged);
    ruler.remove();
  };
}
