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
  // The font at 13 px as each engine measures it, and the lines at which the pictures of both renderers were the same.
  it.each([
    ["Chromium", 1, 17, 18, 4, 13, 20],
    ["Chromium", 1.25, 22, 23, 5, 17, 25],
    ["Chromium", 1.5, 26, 27, 6, 20, 29],
    ["Chromium", 2, 34, 36, 8, 27, 36],
    ["Chromium", 3, 51, 54, 12, 40, 56],
    ["Safari", 2, 34, 36, 5.9, 27.22, 41.56],
    ["Safari", 3, 51, 54, 8.85, 40.84, 62.32],
  ])("%s at a pixel ratio of %s", (_engine, _dpr, letter, row, depth, baseline, line) => {
    expect(letterLine(letter, row, depth, baseline)).toBeCloseTo(line, 5);
  });

  it("does not put letters so low that the row cuts them off", () => {
    expect(letterLine(17, 18, 2.95, 13.61)).toBeCloseTo(18 + 2 * (18 - 2.95 - 13.61), 5);
  });
});
