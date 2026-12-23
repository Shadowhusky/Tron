import { describe, expect, it } from "vitest";
import { speedAtEnd } from "../features/terminal/touchScroll";

describe("the speed of a finger that leaves", () => {
  const every8ms = (...ys: number[]) => ys.map((y, i) => ({ at: i * 8, y }));

  it("is that of its last moves, and up is forwards", () => {
    expect(speedAtEnd(every8ms(400, 392, 384, 376), 26)).toBeCloseTo(1);
    expect(speedAtEnd(every8ms(100, 116, 132), 18)).toBeCloseTo(-2);
    // Slow for a long time, and then quick.
    expect(speedAtEnd([{ at: 0, y: 500 }, { at: 300, y: 490 }, { at: 320, y: 450 }, { at: 340, y: 410 }], 345)).toBeCloseTo(2);
  });

  it("is nothing for a finger that rested or only touched, and has a limit", () => {
    expect(speedAtEnd(every8ms(400, 300, 200), 200)).toBe(0);
    expect(speedAtEnd([{ at: 0, y: 400 }], 5)).toBe(0);
    expect(speedAtEnd([], 5)).toBe(0);
    expect(speedAtEnd(every8ms(800, 0), 9)).toBe(6);
  });
});
