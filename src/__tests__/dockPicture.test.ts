import { describe, expect, it } from "vitest";
import { pictureInDock } from "../../electron/dockPicture";

const green = { icon: "green", macos: "26.6" };

describe("the picture of Tron in the Dock", () => {
  it("is of the icon it was installed with", () => {
    expect(pictureInDock(null, green, true)).toEqual(green);
  });

  it("may be an old one after an update from a version that left no note", () => {
    const picture = pictureInDock(null, green, false);
    expect(picture.icon).not.toBe("green");
    // Also at every start after that.
    expect(pictureInDock(picture, green, false)).toBe(picture);
  });

  it("stays the old one when an update brings another icon", () => {
    expect(pictureInDock({ icon: "purple", macos: "26.6" }, green, false).icon).toBe("purple");
  });

  it("is a new one after an update of macOS", () => {
    expect(pictureInDock({ icon: "purple", macos: "26.5" }, green, false)).toEqual(green);
  });
});
