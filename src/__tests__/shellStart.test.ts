import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { whenStarted } from "../../shared/shellStart.cjs";

describe("whenStarted", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** How long it waits for a shell to which things happen after so many milliseconds. */
  async function waits(prompt: { tells: boolean; speaks: boolean } | undefined, ...happens: [number, "prints" | "prompt"][]) {
    const output = { openedAt: Date.now(), printedAt: 0 };
    for (const [ms, what] of happens)
      setTimeout(() => {
        output.printedAt = Date.now();
        if (what === "prompt") prompt!.speaks = true;
      }, ms);
    const start = Date.now();
    let waited = -1;
    void whenStarted(output, prompt).then(() => (waited = Date.now() - start));
    await vi.advanceTimersByTimeAsync(30_000);
    return Math.round(waited / 100) * 100;
  }
  const marks = () => ({ tells: true, speaks: false });

  it("waits for the first prompt, however long the startup files are quiet in between", async () => {
    expect(await waits(marks(), [200, "prints"], [4000, "prompt"])).toBe(4000);
    expect(await waits({ tells: true, speaks: true })).toBe(0);
  });

  it("goes on without a mark when a shell prints none or somebody has switched it off", async () => {
    expect(await waits(undefined, [300, "prints"], [900, "prints"])).toBe(1700);
    expect(await waits(marks(), [300, "prints"])).toBe(5300);
  });

  it("gives up on a shell that says nothing, and never waits for one that has been there for a while", async () => {
    expect(await waits(marks())).toBe(20_000);
    await expect(Promise.race([whenStarted({ openedAt: Date.now() - 60_000, printedAt: Date.now() }).then(() => "at once"), vi.advanceTimersByTimeAsync(100).then(() => "late")])).resolves.toBe("at once");
    await expect(whenStarted(undefined)).resolves.toBeUndefined();
  });
});
