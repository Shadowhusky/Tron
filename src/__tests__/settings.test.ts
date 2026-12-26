import { describe, expect, it } from "vitest";
import { defaultsFor, withDefaults } from "../constants/hotkeys";
import { standing, startingModel } from "../features/settings/providers";
import { resolveSection } from "../features/settings/sections";
import { clashOf, SHORTCUT_GROUPS, unusable } from "../features/settings/shortcuts";
import { firstModel } from "../services/ai/providerSetup";
import type { AIConfig } from "../types";
import { folderAbove, inOrder, pathInside, placeOfFolder } from "../utils/folderPath";

const config = (over: Partial<AIConfig>): AIConfig => ({ provider: "openai", model: "", ...over });

describe("sections", () => {
  it("answers to the names other parts of the app still use", () => {
    expect(resolveSection("ai")).toBe("models");
    expect(resolveSection("ssh")).toBe("machines");
    expect(resolveSection("remote")).toBe("machines");
    expect(resolveSection("shortcuts")).toBe("shortcuts");
    expect(resolveSection("nonsense")).toBeNull();
    expect(resolveSection(null)).toBeNull();
  });
});

describe("shortcuts", () => {
  it.each([true, false])("come without two actions on the same keys (command key: %s)", (command) => {
    const defaults = defaultsFor(command);
    for (const { id, optional } of SHORTCUT_GROUPS.flatMap((g) => g.shortcuts)) {
      expect(!!defaults[id], id).toBe(!optional);
      expect(clashOf(id, defaults[id], defaults), id).toBeUndefined();
    }
  });

  it("name the action that has the keys already", () => {
    const defaults = defaultsFor(true);
    expect(clashOf("newTab", defaults.openSettings, defaults)?.id).toBe("openSettings");
  });

  it("never need the Windows key, and keep what somebody chose", () => {
    const defaults = defaultsFor(false);
    expect(Object.values(defaults).filter((combo) => combo.includes("meta"))).toEqual([]);
    expect(withDefaults({ newTab: "meta+t", closeTab: "f4" }, false)).toEqual({ ...defaults, closeTab: "f4" });
    expect(withDefaults({ newTab: "ctrl+n" }, true)).toEqual({ ...defaultsFor(true), newTab: "ctrl+n" });
  });

  it("cannot be keys that somebody types with", () => {
    expect(unusable("k")).not.toBe("");
    expect(unusable("shift+k")).not.toBe("");
    expect(unusable("meta+k")).toBe("");
    expect(unusable("f5")).toBe("");
  });
});

describe("how a provider is doing", () => {
  it("never calls a refused key or a silent server ready", () => {
    expect(standing(config({ apiKey: "k" }), { state: "refused" }).ready).toBe(false);
    expect(standing(config({ provider: "ollama", baseUrl: "http://localhost:11434" }), { state: "unreachable" }).ready).toBe(false);
    expect(standing(config({ provider: "ollama", baseUrl: "http://localhost:11434" }), { state: "ready", models: [] }).ready).toBe(false);
    expect(standing(config({ provider: "openai-compat", baseUrl: "https://a.example/v1" }), undefined).ready).toBe(false);
  });

  it("keeps a saved key usable while the network is down", () => {
    expect(standing(config({ apiKey: "k" }), { state: "unreachable" }).ready).toBe(true);
    expect(standing(config({}), undefined)).toEqual({ text: "Add a key", ready: false });
  });
});

describe("the model to start with", () => {
  it("stays the one that was chosen, unless this computer no longer has it", () => {
    expect(startingModel(config({ model: "mine" }), ["other"])).toBe("mine");
    expect(startingModel(config({ provider: "ollama", model: "gone" }), ["qwen3:8b"])).toBe("qwen3:8b");
    expect(startingModel(config({ provider: "ollama", model: "" }), [])).toBe("");
  });

  it("can hold a conversation", () => {
    expect(firstModel("ollama", ["nomic-embed-text", "llama3.3:70b"])).toBe("llama3.3:70b");
    expect(firstModel("claude-code", [])).toBe("default");
  });
});

describe("folders", () => {
  it("go up to the top of the disk and no further", () => {
    expect(folderAbove("/Users/sam/")).toBe("/Users");
    expect(folderAbove("/Users")).toBe("/");
    expect(folderAbove("/")).toBeNull();
    expect(folderAbove("C:\\Users")).toBe("C:\\");
    expect(folderAbove("C:\\")).toBeNull();
    expect(folderAbove("~")).toBeNull();
  });

  it("a folder is where the end of a long way says", () => {
    expect(placeOfFolder("/Users/sam/Projects/shop")).toBe("~/Projects");
    expect(placeOfFolder("/shop")).toBe("/");
    expect(placeOfFolder("/Volumes/An outside disk/Projects/shop")).toBe("…/An outside disk/Projects");
    expect(placeOfFolder("/srv/customers/with-a-name-that-is-longer-than-the-line/shop")).toBe("…/with-a-name-that-is-longer-than-the-line");
    expect(placeOfFolder("D:\\work\\customers\\in the north\\shop")).toBe("…\\customers\\in the north");
  });

  it("join names in the way of the machine they are on", () => {
    expect(pathInside("/", "etc")).toBe("/etc");
    expect(pathInside("/Users/sam", "a b")).toBe("/Users/sam/a b");
    expect(pathInside("C:\\", "Users")).toBe("C:\\Users");
  });

  it("come before files, hidden ones last", () => {
    const list = [
      { name: "b.txt", isDirectory: false },
      { name: ".git", isDirectory: true },
      { name: "src10", isDirectory: true },
      { name: "src2", isDirectory: true },
    ];
    expect(list.sort(inOrder).map((e) => e.name)).toEqual(["src2", "src10", ".git", "b.txt"]);
  });
});
