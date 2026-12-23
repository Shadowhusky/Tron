import { createRequire } from "node:module";
import { Terminal } from "@xterm/headless";
import { describe, expect, it, vi } from "vitest";
import { makeSturdy as inPages } from "../features/terminal/sturdy";

const require = createRequire(import.meta.url);
const { makeSturdy: atTheShells }: typeof import("../../shared/sturdy.cjs") = require("../../shared/sturdy.cjs");

const HUGE = 2 ** 31 - 1;
const rowsOf = (term: Terminal) => Array.from({ length: term.rows }, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true));

describe.each([["in pages", inPages], ["at the shells", atTheShells]])("a terminal %s", (_, makeSturdy) => {
  const after = async (text: string) => {
    const term = new Terminal({ cols: 20, rows: 5, allowProposedApi: true, logLevel: "off" });
    makeSturdy(term as never);
    await new Promise<void>((done) => term.write(`one\r\ntwo\r\nx${text}`, done));
    return term;
  };

  it.each([..."ILMSTZb"].map((kind) => [kind, `\x1b[${HUGE}${kind}`]))("goes on at once after the largest number for %s", async (_kind, sequence) => {
    const from = performance.now();
    const term = await after(`${sequence}\x1b[H\x1b[2Jafter`);
    expect(performance.now() - from).toBeLessThan(500);
    expect(rowsOf(term)[0]).toBe("after");
  });

  it("still does what smaller numbers say", async () => {
    expect(rowsOf(await after("\x1b[H\x1b[2L"))).toEqual(["", "", "one", "two", "x"]);
    expect(rowsOf(await after("\x1b[H\x1b[M"))).toEqual(["two", "x", "", "", ""]);
    expect(rowsOf(await after("\x1b[3b"))).toEqual(["one", "two", "xxxx", "", ""]);
    expect(rowsOf(await after("\x1b[2Iy"))).toEqual(["one", "two", "x               y", "", ""]);
  });

  it.each(["\x1b[1J", "\x1b[?1J"])("is empty after everything up to its last cell was erased with %j", async (sequence) => {
    const term = await after(`\x1b[5;20H${sequence}\x1b[Hafter`);
    expect(rowsOf(term)).toEqual(["after", "", "", "", ""]);
    // From any other place the rest stays.
    expect(rowsOf(await after("\x1b[2;2H\x1b[1J"))).toEqual(["", "  o", "x", "", ""]);
  });
});

it("a page goes on after an error in the terminal", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const term = new Terminal({ cols: 20, rows: 5, allowProposedApi: true, logLevel: "off" });
  inPages(term as never);
  term.parser.registerCsiHandler({ final: "y" }, () => {
    throw new Error("broken");
  });
  await new Promise<void>((done) => term.write("before\x1b[y", done));
  await new Promise<void>((done) => term.write("\r\nafter", done));
  expect(rowsOf(term).slice(0, 2)).toEqual(["before", "after"]);
  expect(said).toHaveBeenCalledOnce();
  said.mockRestore();
});
