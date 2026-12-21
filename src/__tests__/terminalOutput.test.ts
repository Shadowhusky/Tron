import { Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import { createConfirmer, writeNow } from "../features/terminal/output";

const firstRow = (term: Terminal) => term.buffer.active.getLine(0)?.translateToString(true);

describe("writeNow", () => {
  it("has read the output when it returns, without waiting for a timer", () => {
    vi.useFakeTimers();
    const term = new Terminal({ allowProposedApi: true });
    const done = vi.fn();
    writeNow(term, "one", done);
    expect(firstRow(term)).toBe("one");
    expect(done).toHaveBeenCalledTimes(1);
    writeNow(term, " two");
    expect(firstRow(term)).toBe("one two");
    vi.useRealTimers();
  });
});

describe("createConfirmer", () => {
  const confirmed = (...positions: (number | undefined)[]) => {
    const send = vi.fn();
    const confirm = createConfirmer(send);
    positions.forEach(confirm);
    return send.mock.calls.map(([at]) => at);
  };

  it("answers the first output at once and then every 5,000 characters", () => {
    expect(confirmed(120, 130, 5_119, 5_120, 9_000, 40_000)).toEqual([120, 5_120, 40_000]);
  });

  it("starts anew with a new shell", () => {
    expect(confirmed(90_000, 40, 60, 5_100)).toEqual([90_000, 40, 5_100]);
  });

  it("stays quiet towards an older Tron", () => {
    expect(confirmed(undefined, undefined)).toEqual([]);
  });
});
