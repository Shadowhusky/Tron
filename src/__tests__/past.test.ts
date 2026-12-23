import { describe, expect, it } from "vitest";
import { pictureIn, printableAgain, withSize } from "../features/terminal/past";

describe("what an older Tron has kept of a terminal", () => {
  it("is printed again without what would place, ask or report", () => {
    expect(printableAgain("\x1b[2J\x1b[3;4Hone\r\n\x1b[31mtwo\x1b[0m\x1b[6n\x1b[>c\x1b[?1003h\x1b[?25l\r\n", false)).toBe("one\r\n\x1b[31mtwo\x1b[0m\r\n");
    // The console of Windows places nearly everything.
    expect(printableAgain("\x1b[3;4Hone\x1b[6n", true)).toBe("\x1b[3;4Hone");
  });

  it("shows nothing of what programs drew on the other screen", () => {
    expect(printableAgain("% ls\r\na b\r\n% vim\r\n\x1b[?1049h\x1b[Hin vim\x1b[?1049l% \x1b[1mpwd\x1b[0m\r\n/tmp\r\n", false)).toBe("% ls\r\na b\r\n% vim\r\n% pwd\r\n/tmp\r\n");
    expect(printableAgain("% vim\r\n\x1b[?1049h\x1b[Hin vim", false)).toBe("% vim\r\n");
    expect(printableAgain("still in vim\x1b[?1049l% ls\r\n", false)).toBe("% ls\r\n");
  });

  it("is only its end where that is enough, from the start of a line", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}\r\n`).join("");
    expect(printableAgain(lines, false, 40)).toBe("line 96\r\nline 97\r\nline 98\r\nline 99\r\n");
    expect(printableAgain("short\r\n", false, 40)).toBe("short\r\n");
  });
});

it("a picture that is kept with a session knows its size", () => {
  const picture = { text: "\x1b[31mone\x1b[m", cols: 120, rows: 40 };
  expect(pictureIn(withSize(picture))).toEqual(picture);
  expect(pictureIn("% ls\r\n")).toBeNull();
});
