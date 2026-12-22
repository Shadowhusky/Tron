import { describe, expect, it } from "vitest";
import { letterLine, wholePixels } from "../features/terminal/cells";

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

describe("letterLine", () => {
  // The font's metrics as Chromium rounds them for 13 px, and how many device pixels WebGL draws the letters lower.
  it.each([
    [1, 13, 4, 18, 1],
    [1.25, 16, 5, 23, 1],
    [1.5, 20, 6, 27, 1],
    [2, 26, 8, 36, 0],
    [3, 39, 12, 54, 0],
  ])("at a pixel ratio of %s the page sets the letters where WebGL draws them", (dpr, ascent, descent, row, lower) => {
    expect(letterLine(ascent, descent, 17 * dpr, 1.06)).toBe(row + 2 * lower);
  });
});
