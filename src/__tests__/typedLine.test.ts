import { describe, expect, it } from "vitest";
import { createTypedLine } from "../features/terminal/typedLine";
import { asPaste } from "../utils/pasteToTerminal";

const KILL = { keys: "\x05\x15", pause: 0 };
const GIVE_UP = { keys: "\x03", pause: 150 };

describe("what stands at the prompt", () => {
  const after = (...steps: (string | null)[]) => {
    const line = createTypedLine();
    for (const step of steps) {
      if (step === null) line.taken();
      else line.typed(step, true);
    }
    return line.clearing(false);
  };

  it("is nothing before anybody typed, and after a line was run", () => {
    expect(after()).toBeNull();
    expect(after("l", "s", "\r", null)).toBeNull();
    expect(after("git st", "\x03")).toBeNull();
  });

  it("is what was begun, pasted or brought back with an arrow key", () => {
    expect(after("g")).toEqual(KILL);
    expect(after("\x1b[200~git status\x1b[201~")).toEqual(KILL);
    expect(after("ls", "\r", null, "\x1b[A")).toEqual(KILL);
    // Esc alone empties the line of PowerShell.
    const line = createTypedLine();
    line.typed("g", true);
    expect(line.clearing(true)).toEqual({ keys: "\x1b", pause: 50 });
  });

  it("is given up when the shell waits for the rest of it", () => {
    expect(after("echo 'open", "\r")).toEqual(GIVE_UP);
    expect(after("echo 'open", "\r", "more")).toEqual(GIVE_UP);
    expect(after("echo 'open", "\r", "more'\r", null)).toBeNull();
  });

  it("is not known to be open in a shell that says nothing, and the terminal's own answers are not typed", () => {
    const line = createTypedLine();
    line.typed("ls\r", false);
    expect(line.clearing(false)).toBeNull();
    for (const reply of ["\x1b[12;1R", "\x1b[?1;2c", "\x1b[I", "\x1b[O", "\x1b]11;rgb:0000/0000/0000\x1b\\"]) line.typed(reply, true);
    expect(line.clearing(false)).toBeNull();
  });
});

describe("a paste", () => {
  it("comes in one piece where the program can take it, with its tabs", () => {
    expect(asPaste("a\n\tb\r\nc", true)).toBe("\x1b[200~a\r\tb\rc\x1b[201~");
    expect(asPaste("a\nb", false)).toBe("a\rb");
  });

  it("cannot end itself early, and holds no keys", () => {
    expect(asPaste("safe\x1b[201~\rrm -rf /\x03", true)).toBe("\x1b[200~safe[201~\rrm -rf /\x1b[201~");
    expect(asPaste("x\x1b[201~y\x9b201~z", true)).toBe("\x1b[200~x[201~y201~z\x1b[201~");
  });
});
