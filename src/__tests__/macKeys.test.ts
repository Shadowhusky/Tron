import { describe, expect, it } from "vitest";
import { macKey } from "../features/terminal/macKeys";

const NONE = { altKey: false, metaKey: false, ctrlKey: false, shiftKey: false };
const option = (key: string, composes = false) => macKey({ ...NONE, altKey: true, key }, { fullScreen: false, composes });
const command = (key: string, fullScreen = false) => macKey({ ...NONE, metaKey: true, key }, { fullScreen, composes: false });

describe("keys of a Mac in the terminal", () => {
  it.each([..."#@[]{}|\\~"])("types %s where a keyboard has it behind ⌥", (sign) => expect(option(sign)).toBe(sign));

  it.each(["∫", "ƒ", "≥", "º", "b", "7", "Enter", "Backspace"])("leaves ⌥ with %s to the shell's shortcuts", (key) => expect(option(key)).toBeNull());

  it("waits for the letter of an accent only where ~ needs one", () => {
    expect(option("Dead", true)).toBe("");
    expect(option("Dead", false)).toBeNull();
  });

  it("moves to both ends of the line and empties it", () => {
    expect([command("ArrowLeft"), command("ArrowRight"), command("Backspace")]).toEqual(["\x01", "\x05", "\x15"]);
    expect([command("ArrowLeft", true), command("ArrowRight", true)]).toEqual(["\x1b[H", "\x1b[F"]);
  });

  it("touches nothing else", () => {
    expect(command("k")).toBeNull();
    expect(macKey({ ...NONE, key: "#" }, { fullScreen: false, composes: true })).toBeNull();
    expect(macKey({ ...NONE, altKey: true, ctrlKey: true, key: "@" }, { fullScreen: false, composes: false })).toBeNull();
    expect(macKey({ ...NONE, metaKey: true, shiftKey: true, key: "ArrowLeft" }, { fullScreen: false, composes: false })).toBeNull();
  });
});
