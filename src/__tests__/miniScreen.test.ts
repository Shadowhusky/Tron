import { Terminal } from "@xterm/headless";
import type { Terminal as Shown } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { readRows } from "../features/terminal/miniScreen";
import { terminalColours } from "../features/terminal/theme";

const shown = async (text: string, look: string) => {
  const term = new Terminal({ cols: 40, rows: 5, allowProposedApi: true, ...(terminalColours(look) as object) });
  await new Promise<void>((done) => term.write(text, done));
  return readRows(term as unknown as Shown, 5)[0];
};

describe("a small picture of a terminal", () => {
  it("has the colours of the terminal, and on white those that can be read there", async () => {
    const text = "plain \x1b[33myellow \x1b[38;5;228mpale \x1b[38;2;255;255;255mwhite";
    expect((await shown(text, "dark")).map(({ colour }) => colour)).toEqual([undefined, "#d9b45b", "#ffff87", "#ffffff"]);
    const [, yellow, pale, white] = await shown(text, "light");
    expect(yellow.colour).toBe("#8a6100");
    for (const { colour } of [pale, white]) {
      const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour!.slice(at, at + 2), 16));
      expect(Math.max(r, g, b)).toBeLessThan(130);
    }
  });
});
