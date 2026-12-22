import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { VisibleCommands }: typeof import("../../shared/visibleCommands.cjs") = require("../../shared/visibleCommands.cjs");
const { readableHistory }: typeof import("../../shared/execOutput.cjs") = require("../../shared/execOutput.cjs");

function fakeSession() {
  const listeners = new Set<(data: string) => void>();
  const typed: string[] = [];
  const hidden: boolean[] = [];
  return {
    typed,
    hidden,
    print: (data: string) => listeners.forEach((listener) => listener(data)),
    marker: () => typed.join("").match(/__TRON_DONE_[a-z0-9]+__/)?.[0] ?? "",
    session: {
      shell: {
        onData(listener: (data: string) => void) {
          listeners.add(listener);
          return { dispose: () => listeners.delete(listener) };
        },
      },
      type: (data: string) => typed.push(data),
      output: { hideMarkers: (on: boolean) => hidden.push(on) },
    },
  };
}

describe("VisibleCommands", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("gives back what the command printed and its exit code, and shows the marker again afterwards", async () => {
    const fake = fakeSession();
    const running = new VisibleCommands(() => fake.session).run("a", "ls");
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.typed.at(-1)).toMatch(/^ls; printf '\\n__TRON_DONE_[a-z0-9]+__%d\\n' \$\?\r$/);
    fake.print(`ls; printf '\\n${fake.marker()}%d\\n' $?\r\nfile.txt\r\n\r\n${fake.marker()}3\r\n`);
    await expect(running).resolves.toEqual({ stdout: "file.txt", exitCode: 3 });
    expect(fake.hidden).toEqual([true, false]);
  });

  it("returns what a program printed once it waits for input, and stops that program before the next command", async () => {
    const fake = fakeSession();
    const commands = new VisibleCommands(() => fake.session);
    const first = commands.run("a", "npm init");
    await vi.advanceTimersByTimeAsync(100);
    fake.print("package name: ");
    await vi.advanceTimersByTimeAsync(8_000);
    await expect(first).resolves.toEqual({ stdout: "package name:", exitCode: 124 });

    void commands.run("a", "ls");
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.typed.at(-1)).toBe("\x03");
  });

  it("keeps waiting while a command prints nothing at all, up to two minutes", async () => {
    const fake = fakeSession();
    const running = new VisibleCommands(() => fake.session).run("a", "sleep 600");
    let done = false;
    void running.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(60_100);
    await expect(running).resolves.toEqual({ stdout: "", exitCode: 124 });
  });

  it("says so when the session does not exist", async () => {
    await expect(new VisibleCommands(() => undefined).run("gone", "ls")).resolves.toEqual({
      stdout: "",
      exitCode: 1,
      error: "No PTY session found",
    });
  });
});

describe("readableHistory", () => {
  it("keeps the last lines as plain text, without colours, markers or overwritten progress", () => {
    const history = "one\r\n\x1b[32mtwo\x1b[0m\r\n10%\r50%\r100%\r\nls; printf '\\n__TRON_DONE_ab12__%d\\n' $?\r\n\n__TRON_DONE_ab12__0\r\nthree\r\n";
    expect(readableHistory(history, 3)).toBe("100%\r\nls\r\nthree\r");
  });

  it("keeps a last line without a newline, which zsh moves out of the prompt's way", () => {
    const history = `lost${" ".repeat(80)}\r\r\x1b]1337;TronBlockEnd;1;1;0;%2F\x07\x1b]1337;TronPrompt\x07\r\x1b[J~ ❯ `;
    expect(readableHistory(history)).toBe("lost\r\n~ ❯ ");
  });

  it("says when there is nothing", () => {
    expect(readableHistory("")).toBe("(No terminal output yet)");
    expect(readableHistory("\x1b[2J\r\n")).toBe("(No output)");
  });
});
