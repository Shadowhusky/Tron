import { createRequire } from "node:module";
import { expect, it } from "vitest";

const { ProgramSays }: typeof import("../../shared/programSays.cjs") = createRequire(import.meta.url)("../../shared/programSays.cjs");

it("knows of a line that somebody has begun and not sent", () => {
  const says = new ProgramSays();
  const after = (...keys: string[]) => {
    for (const key of keys) says.typed(key);
    return says.isBegun;
  };
  expect(says.isBegun).toBe(false);
  // Keys for a menu, and what a terminal says by itself, begin nothing.
  expect(after("\x1b[A", "2", " ", "\x1b[I", "\x1b[24;80R")).toBe(false);
  expect(after("a", "\x1b[D")).toBe(true);
  expect(after("\r")).toBe(false);
  expect(after("\x1b[200~a paste\x1b[201~")).toBe(true);
  expect(after("\x03")).toBe(false);
  // What Tron types is sent with it.
  expect(after("\x1b[200~Please fix it.\x1b[201~\r")).toBe(false);
});
