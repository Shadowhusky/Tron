import { describe, expect, it } from "vitest";
import { withDefaults } from "../constants/hotkeys";
import { eventToCombo, keyNames, matchesHotkey } from "../hooks/useHotkey";
import { acceleratorOf } from "../services/summon";

const press = (key: string, code = "", held: string[] = []) =>
  ({ key, code, metaKey: held.includes("meta"), ctrlKey: held.includes("ctrl"), shiftKey: held.includes("shift"), altKey: held.includes("alt") }) as KeyboardEvent;

it("a shortcut that is new in a version takes no keys that somebody has given to something else", () => {
  expect(withDefaults({}, true).goToBox).toBe("meta+l");
  expect(withDefaults({ clearTerminal: "meta+l" }, true)).toMatchObject({ clearTerminal: "meta+l", goToBox: "" });
  expect(withDefaults({ clearTerminal: "meta+l", goToBox: "meta+j" }, true)).toMatchObject({ clearTerminal: "meta+l", goToBox: "meta+j" });
});

describe("shortcuts on keyboards of the world", () => {
  it.each([
    ["a Russian one", press("е", "KeyT", ["meta"]), "meta+t"],
    ["a Greek one", press("Κ", "KeyK", ["ctrl", "shift"]), "ctrl+shift+k"],
    ["a Hebrew one", press("כ", "KeyF", ["meta"]), "meta+f"],
    ["a French one, by what is printed on the key", press("a", "KeyQ", ["meta"]), "meta+a"],
    ["a German one, by what is printed on the key", press("z", "KeyY", ["ctrl", "shift"]), "ctrl+shift+z"],
  ])("are read on %s", (_, event, combo) => {
    expect(matchesHotkey(event, combo)).toBe(true);
    expect(eventToCombo(event)).toBe(combo);
  });

  it("do not take the key of another letter", () => {
    expect(matchesHotkey(press("a", "KeyQ", ["meta"]), "meta+q")).toBe(false);
    expect(matchesHotkey(press("t", "KeyT", ["ctrl"]), "meta+t")).toBe(false);
    expect(matchesHotkey(press("ü", "BracketLeft", ["meta"]), "meta+[")).toBe(false);
  });

  it("can use the space bar with every key", () => {
    expect(eventToCombo(press("\u00a0", "Space", ["alt"]))).toBe("alt+space");
    expect(["alt+space", "meta+shift+k", "ctrl+alt+arrowup", "ctrl+plus", "shift+f5"].map(acceleratorOf)).toEqual(["Alt+Space", "Super+Shift+K", "Control+Alt+Up", "Control+Plus", "Shift+F5"]);
  });

  it("make things bigger with every plus there is", () => {
    for (const event of [press("=", "Equal", ["meta"]), press("+", "Equal", ["meta", "shift"]), press("+", "BracketRight", ["meta"]), press("+", "NumpadAdd", ["meta"])]) {
      expect(matchesHotkey(event, "meta+=")).toBe(true);
    }
    expect(matchesHotkey(press("-", "Minus", ["meta"]), "meta+-")).toBe(true);
    expect(matchesHotkey(press("=", "Equal", ["meta", "shift"]), "meta+=")).toBe(false);
    expect([keyNames("meta+=", true), keyNames("ctrl+-", false)]).toEqual([["⌘", "+"], ["Ctrl", "−"]]);
  });
});
