import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callIn, watchCalls } from "../features/terminal/callSignal";
import { clearBlocks, createBlockCapture } from "../services/blocks";

describe("what a program wants to say", () => {
  it("comes in the ways of iTerm2 and urxvt", () => {
    expect(callIn(9, "Build done")).toBe("Build done");
    expect(callIn(777, "notify;Backup;finished; 3 files")).toBe("Backup: finished; 3 files");
    expect(callIn(777, "notify;Done")).toBe("Done");
  });

  it("is not a number for ConEmu, nothing else of urxvt, and holds no tricks", () => {
    expect(callIn(9, "4;1;50")).toBeNull();
    expect(callIn(9, "9")).toBeNull();
    expect(callIn(777, "precmd")).toBeNull();
    expect(callIn(9, "  ")).toBeNull();
    expect(callIn(9, `a\u202egnp.exe\n${"b".repeat(300)}`)).toBe(`agnp.exe ${"b".repeat(110)}…`);
  });
});

describe("the bell", () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal("window", { dispatchEvent: (event: CustomEvent) => calls.push(event.detail.message) });
  });
  afterEach(() => {
    clearBlocks("bell");
    vi.unstubAllGlobals();
  });

  it("is heard from a program and not from the shell, and once when it does not stop", async () => {
    const term = new Terminal({ allowProposedApi: true });
    const stop = watchCalls(term, "bell");
    const capture = createBlockCapture("bell");
    const printed = (data: string) => {
      capture(data);
      return new Promise<void>((done) => term.write(data, done));
    };
    await printed("$ \x07");
    expect(calls).toEqual([]);
    await printed("\x1b]1337;TronBlockStart;1;1;make%20all\x07working\x07\x07");
    await printed("\x07\x1b]9;Two warnings\x07");
    expect(calls).toEqual(["make rang the bell", "Two warnings"]);
    stop();
    await printed("\x1b]9;Too late\x07");
    expect(calls).toHaveLength(2);
  });
});
