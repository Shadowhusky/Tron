import { Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import { writeNow } from "../features/terminal/output";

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
