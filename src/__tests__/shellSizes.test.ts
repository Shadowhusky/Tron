import { describe, expect, it } from "vitest";
import { ELSEWHERE, Sizes } from "../../electron/ipc/sizes";

const phone = `${ELSEWHERE}phone.1`;
const tablet = `${ELSEWHERE}tablet.1`;

function shell() {
  const resized: [number, number][] = [];
  const sizes = new Sizes((_id, cols, rows) => resized.push([cols, rows]));
  sizes.started("s", 120, 40);
  return { sizes, resized };
}

describe("the size of a shell that several screens show", () => {
  it("stays the app's while a device only watches", () => {
    const { sizes, resized } = shell();
    sizes.sized("s", phone, 40, 20);
    expect(resized).toEqual([]);
  });

  it("follows the device that is used, and goes back when somebody uses the app", () => {
    const { sizes, resized } = shell();
    sizes.sized("s", phone, 40, 20);
    sizes.used("s", phone);
    sizes.used("s", phone);
    sizes.sized("s", phone, 44, 20);
    sizes.sized("s", "wc-3-1", 100, 30);
    sizes.used("s", "wc-3-1");
    expect(resized).toEqual([[40, 20], [44, 20], [100, 30]]);
  });

  it("goes back to the app when the device that was used lets go, but not for another one", () => {
    const { sizes, resized } = shell();
    sizes.sized("s", phone, 40, 20);
    sizes.sized("s", tablet, 90, 30);
    sizes.used("s", phone);
    sizes.left(tablet, "s");
    sizes.left(phone);
    expect(resized).toEqual([[40, 20], [120, 40]]);
    sizes.used("s", tablet);
    expect(resized).toEqual([[40, 20], [120, 40]]);
  });

  it("stays the app's for a device that writes and shows no terminal", () => {
    const { sizes, resized } = shell();
    sizes.used("s", phone);
    sizes.sized("s", "app", 100, 30);
    expect(resized).toEqual([[100, 30]]);
  });

  it("forgets an ended shell, which may come back under the same id", () => {
    const { sizes, resized } = shell();
    sizes.sized("s", phone, 40, 20);
    sizes.used("s", phone);
    sizes.ended("s");
    sizes.started("s", 80, 24);
    sizes.sized("s", phone, 40, 20);
    sizes.sized("s", "app", 90, 24);
    expect(resized).toEqual([[40, 20], [90, 24]]);
  });
});
