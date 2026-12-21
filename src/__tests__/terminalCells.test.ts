import { describe, expect, it } from "vitest";
import { wholePixels } from "../features/terminal/cells";

describe("wholePixels", () => {
  it.each([
    [7.8, 1],
    [7.8, 2],
    [7.8, 1.1],
    [7.8, 1.25],
    [7.8, 1.5],
    [7.82, 3],
    [8.4, 1.75],
    [7.2, 0.9],
  ])("a %s px letter at a pixel ratio of %s fills whole device pixels in both renderers", (width, dpr) => {
    const cell = wholePixels(width, dpr);
    // WebGL drops the fraction of a device pixel, the DOM renderer keeps it: with whole pixels both draw the same.
    expect(Math.floor(cell * dpr)).toBe(Math.round(width * dpr));
    expect(cell * dpr - Math.round(width * dpr)).toBeLessThan(1e-3);
    expect(Math.abs(cell - width) * dpr).toBeLessThanOrEqual(0.5 + 1e-6);
  });
});
