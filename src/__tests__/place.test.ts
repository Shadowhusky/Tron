import { describe, expect, it } from "vitest";
import { fitted, isPlace } from "../../electron/place";

const main = { x: 0, y: 25, width: 1440, height: 875 };
const beside = { x: 1440, y: 0, width: 2560, height: 1400 };

describe("the place of the window", () => {
  it("stays on every screen that is there, also partly beyond its edge", () => {
    for (const place of [{ x: 100, y: 80, width: 900, height: 700 }, { x: 1300, y: 25, width: 1200, height: 800 }, { x: 2000, y: 300, width: 1800, height: 1000 }, { x: -700, y: 400, width: 900, height: 700 }]) {
      expect(fitted(place, [main, beside], main)).toEqual(place);
    }
  });

  it("goes to the middle when its screen is gone or its top cannot be reached, no larger than the screen", () => {
    expect(fitted({ x: 2000, y: 300, width: 1800, height: 1000 }, [main], main)).toEqual({ width: 1440, height: 875 });
    expect(fitted({ x: 100, y: -300, width: 900, height: 700 }, [main], main)).toEqual({ width: 900, height: 700 });
    expect(fitted({ x: 100, y: 890, width: 900, height: 700 }, [main], main)).toEqual({ width: 900, height: 700 });
    expect(fitted({ x: 1400, y: 100, width: 900, height: 700 }, [main], main)).toEqual({ width: 900, height: 700 });
  });

  it("is only taken from a file that holds one", () => {
    expect(isPlace({ x: 0, y: 0, width: 800, height: 600 })).toBe(true);
    for (const other of [null, [], {}, { x: 0, y: 0, width: 800 }, { x: 0, y: "0", width: 800, height: 600 }, { x: 0, y: 0, width: 5, height: 5 }]) expect(isPlace(other)).toBe(false);
  });
});
