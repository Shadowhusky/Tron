import type { Terminal } from "@xterm/xterm";

type Size = { width: number; height: number };
type Core = {
  _charSizeService?: { measure(): void; _measureStrategy?: { measure(): Readonly<Size> } };
  _coreBrowserService?: { dpr: number; onDprChange(listener: () => void): { dispose(): void } };
};

/** The width that both renderers draw at `dpr`. WebGL rounds a fraction down, and `n / dpr * dpr` can come out just below `n`. */
export function wholePixels(width: number, dpr: number) {
  const pixels = Math.max(1, Math.round(width * dpr));
  const exact = pixels / dpr;
  return Math.floor(exact * dpr) === pixels ? exact : (pixels + 1e-6) / dpr;
}

/**
 * WebGL draws a character on whole device pixels and drops the fraction of its width, the DOM renderer keeps it. With the
 * width rounded for both, a terminal keeps its columns and every letter its place when it changes renderer.
 */
export function alignCells(term: Terminal) {
  const core = (term as unknown as { _core?: Core })._core;
  const service = core?._charSizeService;
  const strategy = service?._measureStrategy;
  const browser = core?._coreBrowserService;
  if (!service || !strategy || !browser) return () => {};
  const measure = strategy.measure.bind(strategy);
  strategy.measure = () => {
    const { width, height } = measure();
    return { width: wholePixels(width, browser.dpr), height };
  };
  service.measure();
  // A zoom or another display changes the number of device pixels.
  const change = browser.onDprChange(() => service.measure());
  return () => change.dispose();
}
