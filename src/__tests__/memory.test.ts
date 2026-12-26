import { afterEach, describe, expect, it, vi } from "vitest";
import { memory, PICTURES, tabMemory } from "../services/memory";
import { storageOf } from "./fixtures/storage";

const given = (storage: object, name = "localStorage") => (vi.stubGlobal(name, storage), storage as ReturnType<typeof storageOf>);
afterEach(() => {
  for (const one of [memory, tabMemory]) one.keys().forEach(one.drop);
  vi.unstubAllGlobals();
});

describe("what a browser remembers", () => {
  it("is in its storage", () => {
    const storage = given(storageOf());
    memory.set("tron_theme", "light");
    expect(storage.getItem("tron_theme")).toBe("light");
    storage.setItem("tron_theme", "dark");
    expect(memory.get("tron_theme")).toBe("dark");
    expect(memory.keys()).toEqual(["tron_theme"]);
    memory.drop("tron_theme");
    expect(Object.keys(storage)).toEqual([]);
    expect(memory.get("tron_theme")).toBeNull();
  });

  it("takes the room of the terminals' pictures when it is full, and pictures take no other's", () => {
    const storage = given(storageOf(200));
    memory.set(`${PICTURES}one`, "x".repeat(100));
    memory.set(`${PICTURES}two`, "x".repeat(100));
    expect(Object.keys(storage)).toEqual([`${PICTURES}one`]);
    // One that has grown too large leaves no older one behind.
    memory.set(`${PICTURES}one`, "x".repeat(300));
    expect(memory.keys()).toEqual([]);

    memory.set(`${PICTURES}one`, "x".repeat(100));
    memory.set("tron_layout_v1", "y".repeat(100));
    expect(storage.getItem("tron_layout_v1")).toHaveLength(100);
    expect(Object.keys(storage)).toEqual(["tron_layout_v1"]);
  });

  it("lasts as long as the page when the browser takes no more, and the older one is gone then", () => {
    const storage = given(storageOf(50));
    memory.set("tron_layout_v1", "small");
    memory.set("tron_layout_v1", "y".repeat(100));
    expect(memory.get("tron_layout_v1")).toHaveLength(100);
    expect(storage.getItem("tron_layout_v1")).toBeNull();
    memory.set("tron_layout_v1", "small");
    expect(storage.getItem("tron_layout_v1")).toBe("small");
  });

  it("lasts as long as the page when the browser keeps nothing at all", () => {
    const refused = { get: () => { throw new DOMException("The operation is insecure.", "SecurityError"); }, configurable: true };
    for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(globalThis, name, refused);
    try {
      expect(memory.get("tron_theme")).toBeNull();
      memory.set("tron_theme", "light");
      tabMemory.set("tron_theme", "dark");
      expect([memory.get("tron_theme"), tabMemory.get("tron_theme")]).toEqual(["light", "dark"]);
      expect(memory.keys()).toEqual(["tron_theme"]);
      memory.drop("tron_theme");
      expect(memory.get("tron_theme")).toBeNull();
    } finally {
      for (const name of ["localStorage", "sessionStorage"]) Reflect.deleteProperty(globalThis, name);
    }
  });
});
