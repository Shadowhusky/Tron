import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendLine, whenStarted } from "../../shared/shellStart.cjs";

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

describe("a line that is typed for somebody", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function shell(powershell = true) {
    const typed: string[] = [];
    const says = { started: 0, typedAt: 0 };
    const output = { openedAt: 0, printedAt: 1, says };
    sendLine({ type: (data) => void typed.push(data), output, prompt: { powershell, speaks: true, atPrompt: true } }, "claude --resume 1");
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    return { typed, says, pass, prints: () => void (output.printedAt = Date.now()) };
  }

  it("gets another Return where PowerShell shows it and has lost the first one", async () => {
    const { typed, says, pass, prints } = shell();
    await pass(20);
    prints();
    await pass(400);
    expect(typed).toEqual(["claude --resume 1\r"]);
    await pass(300);
    expect(typed).toEqual(["claude --resume 1\r", "\r"]);
    says.started++;
    prints();
    await pass(60_000);
    expect(typed).toHaveLength(2);
  });

  it("gets none that the program could take for an answer", async () => {
    const taken = shell();
    await taken.pass(20);
    taken.prints();
    taken.says.started++;
    // Nothing is shown before the shell reads, and then it finds the first one.
    const slow = shell();
    const other = shell(false);
    other.prints();
    await slow.pass(60_000);
    for (const { typed } of [taken, slow, other]) expect(typed).toHaveLength(1);
  });

  it("is left alone once somebody types there, and where the shell waits for the rest of it", async () => {
    const { typed, says, pass, prints } = shell();
    await pass(20);
    prints();
    says.typedAt = Date.now();
    await pass(60_000);
    expect(typed).toHaveLength(1);

    const open = shell();
    for (let s = 0; s < 60; s++) {
      open.prints();
      await open.pass(10_000);
    }
    expect(open.typed.length).toBeLessThanOrEqual(5);
  });
});
