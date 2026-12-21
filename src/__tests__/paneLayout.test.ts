import { describe, expect, it } from "vitest";
import type { LayoutNode } from "../types";
import { layoutPanes, moveDivider, placeOf, replaceSizes, sheetLayout, toPixels, type Area } from "../utils/paneLayout";

const leaf = (sessionId: string): LayoutNode => ({ type: "leaf", sessionId });
const split = (direction: "horizontal" | "vertical", sizes: number[], ...children: LayoutNode[]): LayoutNode => ({ type: "split", direction, sizes, children });

/** What the browser makes of the calc() for a pane area of this size. */
function pixels(value: string, whole: number) {
  const [, pct, px] = value.match(/^calc\((-?[\d.]+)% \+ (-?[\d.]+)px\)$/)!;
  return toPixels({ pct: +pct, px: +px }, whole);
}
const rect = (area: Area, w: number, h: number) => {
  const place = placeOf(area);
  return [pixels(place.left, w), pixels(place.top, h), pixels(place.width, w), pixels(place.height, h)].map(Math.round);
};

describe("layoutPanes", () => {
  it("gives a single pane everything", () => {
    const { panes, dividers } = layoutPanes(leaf("a"), 8);
    expect(rect(panes[0].area, 1000, 600)).toEqual([0, 0, 1000, 600]);
    expect(dividers).toEqual([]);
  });

  it("leaves the gap out of what panes share", () => {
    const { panes, dividers } = layoutPanes(split("horizontal", [50, 50], leaf("a"), leaf("b")), 8);
    expect(panes.map((p) => rect(p.area, 1008, 600))).toEqual([[0, 0, 500, 600], [508, 0, 500, 600]]);
    expect(rect(dividers[0].area, 1008, 600)).toEqual([500, 0, 8, 600]);
  });

  it("places nested splits and marks the top left pane", () => {
    const { panes, dividers } = layoutPanes(
      split("horizontal", [60, 40], split("vertical", [1, 3], leaf("a"), leaf("b")), leaf("c")),
      8,
    );
    expect(panes.map((p) => [p.leaf.sessionId, p.corner, ...rect(p.area, 1008, 408)])).toEqual([
      ["a", true, 0, 0, 600, 100],
      ["b", false, 0, 108, 600, 300],
      ["c", false, 608, 0, 400, 408],
    ]);
    expect(dividers.map((d) => [d.path, d.index, d.axis])).toEqual([[[0], 0, "y"], [[], 0, "x"]]);
  });

  it("shares evenly when stored sizes don't fit the children", () => {
    const { panes } = layoutPanes(split("horizontal", [100], leaf("a"), leaf("b")), 0);
    expect(panes.map((p) => rect(p.area, 800, 100)[2])).toEqual([400, 400]);
  });
});

describe("moveDivider", () => {
  it("moves a share between two neighbours only", () => {
    expect(moveDivider([50, 25, 25], 0, 0.1)).toEqual([60, 15, 25]);
  });

  it("stops before a pane gets too small", () => {
    expect(moveDivider([50, 50], 0, 0.9)).toEqual([90, 10]);
    expect(moveDivider([50, 50], 0, -0.9)).toEqual([10, 90]);
  });
});

it("replaces the sizes of one nested split", () => {
  const tree = split("horizontal", [50, 50], leaf("a"), split("vertical", [50, 50], leaf("b"), leaf("c")));
  const next = replaceSizes(tree, [1], [30, 70]);
  expect(next).toMatchObject({ sizes: [50, 50], children: [{ sessionId: "a" }, { sizes: [30, 70] }] });
});

describe("sheetLayout", () => {
  it.each([
    ["a laptop", 1192, 884, "beside"],
    ["an iPhone Duo opened sideways", 935, 569, "beside"],
    ["an iPhone Duo opened upright", 653, 851, "stack"],
    ["a phone", 390, 760, "single"],
    ["a wide but very short pane", 1192, 300, "single"],
  ])("%s", (_, width, height, layout) => {
    expect(sheetLayout(width as number, height as number)).toBe(layout);
  });
});
