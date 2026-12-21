import { describe, expect, it } from "vitest";
import { startsPicture } from "../features/terminal/pictures";

const sixel = "\x1bP0;1;0q#0;2;100;0;0#0~~~~~~\x1b\\";
const iterm = "\x1b]1337;File=inline=1;size=68:iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==\x07";

/** Where xterm picks the handler: at the `q` of a DCS, at the `;` after 1337. */
const decisive = (text: string) => (text.includes("\x1bP") ? text.indexOf("q") : text.indexOf("1337;") + 4);

describe("startsPicture", () => {
  it.each([
    ["sixel", sixel],
    ["iTerm", iterm],
  ])("finds a %s picture before xterm picks its handler, wherever the output is cut", (_, picture) => {
    const text = `before\r\n${picture}\r\nafter`;
    const at = text.indexOf("\x1b") + decisive(picture);
    for (let cut = 1; cut < text.length; cut++) {
      const [first, second] = [text.slice(0, cut), text.slice(cut)];
      const found = at < cut ? startsPicture("", first) : startsPicture("", first) || startsPicture(first.slice(-16), second);
      expect(found, `cut at ${cut}`).toBe(true);
    }
  });

  it("leaves Tron's own marks, prompts and colours alone", () => {
    for (const text of [
      "\x1b]1337;TronBlockStart;123;4;ls%20-la\x07",
      "\x1b]1337;TronPrompt\x07$ ",
      "\x1b]133;B\x07",
      "\x1b[1;31mred\x1b[0m \x1b[?2004h",
      "\x1bP+q544e\x1b\\",
    ]) {
      expect(startsPicture("", text), JSON.stringify(text)).toBe(false);
    }
  });
});
