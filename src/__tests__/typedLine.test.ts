import { describe, expect, it, vi } from "vitest";
import { createTypedLine } from "../features/terminal/typedLine";
import { asPaste } from "../utils/pasteToTerminal";

const GIVE_UP = "\x03";

describe("what stands at the prompt", () => {
  const after = (...steps: (string | null)[]) => {
    const line = createTypedLine();
    for (const step of steps) {
      if (step === null) line.taken();
      else line.typed(step, true);
    }
    return line.clearing(true, false);
  };

  it("is nothing before anybody typed, and after a line was run", () => {
    expect(after()).toBeNull();
    expect(after("l", "s", "\r", null)).toBeNull();
    expect(after("git st", "\x03")).toBeNull();
  });

  it("is given up when it was begun, pasted, or brought back with an arrow key", () => {
    expect(after("g")).toBe(GIVE_UP);
    expect(after("\x1b[200~git status\x1b[201~")).toBe(GIVE_UP);
    expect(after("ls", "\r", null, "\x1b[A")).toBe(GIVE_UP);
  });

  it("is given up when the shell waits for the rest of it", () => {
    expect(after("echo 'open", "\r")).toBe(GIVE_UP);
    expect(after("echo 'open", "\r", "more")).toBe(GIVE_UP);
    expect(after("echo 'open", "\r", "more'\r", null)).toBeNull();
  });

  it("is not clear for a moment after a line was sent", () => {
    vi.useFakeTimers();
    try {
      const line = createTypedLine();
      expect(line.unsure()).toBe(0);
      line.typed("sleep 5\r", true);
      expect(line.unsure()).toBe(2000);
      vi.advanceTimersByTime(300);
      expect(line.unsure()).toBe(1700);
      line.taken();
      expect(line.unsure()).toBe(0);
      line.typed("echo 'open\r", true);
      vi.advanceTimersByTime(5000);
      expect(line.unsure()).toBe(0);
      expect(line.clearing(true, false)).toBe(GIVE_UP);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is taken back where a program reads it, which must not end", () => {
    const line = createTypedLine();
    line.typed("Ad", false);
    expect(line.clearing(false, false)).toBe("\x05\x15");
    expect(line.clearing(false, true)).toBe("\x1b");
    line.typed("a\r", false);
    expect(line.clearing(false, false)).toBeNull();
  });

  it("does not count what the terminal answers by itself", () => {
    const line = createTypedLine();
    for (const reply of ["\x1b[12;1R", "\x1b[?1;2c", "\x1b[I", "\x1b[O", "\x1b]11;rgb:0000/0000/0000\x1b\\"]) line.typed(reply, true);
    expect(line.clearing(true, false)).toBeNull();
  });
});

describe("a paste", () => {
  it("comes in one piece where the program can take it, with its tabs", () => {
    expect(asPaste("a\n\tb\r\nc", true)).toBe("\x1b[200~a\r\tb\rc\x1b[201~");
    expect(asPaste("a\nb", false)).toBe("a\rb");
    expect(asPaste("a\n\tb", false, true)).toBe("a\r\x16\tb");
    expect(asPaste("a\n\tb", true, true)).toBe("\x1b[200~a\r\tb\x1b[201~");
  });

  it("cannot end itself early, and holds no keys", () => {
    expect(asPaste("safe\x1b[201~\rrm -rf /\x03", true)).toBe("\x1b[200~safe[201~\rrm -rf /\x1b[201~");
    expect(asPaste("x\x1b[201~y\x9b201~z", true)).toBe("\x1b[200~x[201~y201~z\x1b[201~");
  });
});
