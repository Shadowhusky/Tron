import { describe, expect, it } from "vitest";
import { topOfToast } from "../components/ui/toastPlace";

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });

describe("the place of a toast", () => {
  const toast = rect(400, 614, 400, 38);

  it("is the usual one above the usual box, and where there is none", () => {
    expect(topOfToast(toast, [])).toBe(614);
    expect(topOfToast(toast, [rect(233, 698, 959, 94)])).toBe(614);
  });

  it("is as far above a box that has grown", () => {
    expect(topOfToast(toast, [rect(233, 628, 959, 164)])).toBe(628 - 46 - 38);
  });

  it("does not care for a box beside it, and is above both where two stand on top of each other", () => {
    expect(topOfToast(toast, [rect(0, 500, 390, 292)])).toBe(614);
    expect(topOfToast(toast, [rect(233, 628, 959, 164), rect(233, 480, 959, 94)])).toBe(480 - 46 - 38);
    expect(topOfToast(toast, [rect(233, 698, 959, 94), rect(233, 300, 959, 94)])).toBe(614);
  });

  it("is never above the window", () => {
    expect(topOfToast(toast, [rect(0, 30, 900, 700)])).toBe(8);
  });
});
