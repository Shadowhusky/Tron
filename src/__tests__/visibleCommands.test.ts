import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { VisibleCommands }: typeof import("../../shared/visibleCommands.cjs") = require("../../shared/visibleCommands.cjs");
const { readableHistory }: typeof import("../../shared/execOutput.cjs") = require("../../shared/execOutput.cjs");

function fakeSession() {
  const listeners = new Set<(data: string) => void>();
  const typed: string[] = [];
  const hidden: boolean[] = [];
  const watchers = new Set<(how: { exitCode: number }) => void>();
  return {
    typed,
    hidden,
    end: (exitCode: number) => watchers.forEach((watcher) => watcher({ exitCode })),
    print: (data: string) => listeners.forEach((listener) => listener(data)),
    marker: () => typed.join("").match(/__TRON_DONE_[a-z0-9]+__/)?.[0] ?? "",
    session: {
      shell: {
        onData(listener: (data: string) => void) {
          listeners.add(listener);
          return { dispose: () => listeners.delete(listener) };
        },
        onExit(watcher: (how: { exitCode: number }) => void) {
          watchers.add(watcher);
          return { dispose: () => watchers.delete(watcher) };
        },
      },
      type: (data: string) => typed.push(data),
      output: { hideMarkers: (on: boolean) => void hidden.push(on), openedAt: 0, printedAt: 1, says: { agentTypes: () => {} } },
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
    await expect(running).resolves.toEqual({ stdout: "file.txt", exitCode: 3, running: false });
    expect(fake.hidden).toEqual([true, false]);
  });

  it("returns what a program printed once it waits for input, and stops that program before the next command", async () => {
    const fake = fakeSession();
    const commands = new VisibleCommands(() => fake.session);
    const first = commands.run("a", "npm init");
    await vi.advanceTimersByTimeAsync(100);
    fake.print("package name: ");
    await vi.advanceTimersByTimeAsync(8_000);
    await expect(first).resolves.toEqual({ stdout: "package name:", exitCode: 124, running: true });

    void commands.run("a", "ls");
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.typed.at(-1)).toBe("\x03");
  });

  it("types the next command only once the shell has answered Ctrl+C, for Windows throws away what comes before", async () => {
    const fake = fakeSession();
    const commands = new VisibleCommands(() => fake.session);
    const first = commands.run("a", "powershell");
    await vi.advanceTimersByTimeAsync(100);
    fake.print("PS C:\\> ");
    await vi.advanceTimersByTimeAsync(8_000);
    await first;
    fake.typed.length = 0;

    const next = commands.run("a", "echo inside");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fake.typed).toEqual(["\x03"]);
    fake.print("^C\r\nPS C:\\> ");
    await vi.advanceTimersByTimeAsync(700);
    expect(fake.typed.at(-1)).toMatch(/^echo inside; /);
    fake.print(`echo inside; …\r\ninside\r\n\r\n${fake.marker()}0\r\n`);
    await expect(next).resolves.toMatchObject({ exitCode: 0, running: false });
  });

  it("is over at once when the command ends the shell", async () => {
    const fake = fakeSession();
    const running = new VisibleCommands(() => fake.session).run("a", "exec nothing");
    await vi.advanceTimersByTimeAsync(100);
    fake.print("exec: nothing: not found");
    fake.end(127);
    await expect(running).resolves.toMatchObject({ exitCode: 127, running: false });
  });

  it("keeps waiting while a command prints nothing at all, up to two minutes", async () => {
    const fake = fakeSession();
    const running = new VisibleCommands(() => fake.session).run("a", "sleep 600");
    let done = false;
    void running.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(60_100);
    await expect(running).resolves.toEqual({ stdout: "", exitCode: 124, running: true });
  });

  it("types a marker that PowerShell understands, and only there", async () => {
    const fake = fakeSession();
    const running = new VisibleCommands(() => ({ ...fake.session, prompt: { atPrompt: false, takesPastes: false, powershell: true } })).run("a", "dir");
    await vi.advanceTimersByTimeAsync(100);
    fake.print("PS C:\\> "); // drawn before it reads
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.typed).toEqual([]);
    await vi.advanceTimersByTimeAsync(150);
    expect(fake.typed[0]).toBe(process.platform === "win32" ? "\x1b" : "\x15");
    expect(fake.typed.at(-1)).toMatch(/^dir; Write-Host "__TRON_DONE_[a-z0-9]+__\$\(.*\)"\r$/);
    fake.print(`PS C:\\> dir\x1b[37m; \x1b[93mWrite-Host \x1b[36m"${fake.marker()}$(\x1b[92mif\x1b[37m($?){0})"\x1b[m\r\nfile.txt\r\n${fake.marker()}0\r\n`);
    await expect(running).resolves.toEqual({ stdout: "file.txt", exitCode: 0, running: false });
  });

  it("types one that fish understands on a computer where that is the shell", async () => {
    const fake = fakeSession();
    const shell = { ...fake.session.shell, loginShell: "fish" };
    const running = new VisibleCommands(() => ({ ...fake.session, shell })).run("a", "ls");
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.typed.at(-1)).toMatch(/^ls; printf '\\n__TRON_DONE_[a-z0-9]+__%d\\n' \$status\r$/);
    fake.print(`ls; printf '\\n${fake.marker()}%d\\n' $status\r\nfile.txt\r\n\r\n${fake.marker()}3\r\n`);
    await expect(running).resolves.toEqual({ stdout: "file.txt", exitCode: 3, running: false });
  });

  it("types nothing into a shell that still reads its startup files", async () => {
    const fake = fakeSession();
    const output = { ...fake.session.output, openedAt: Date.now(), printedAt: 0 };
    const prompt = { atPrompt: false, takesPastes: false, tells: true, speaks: false };
    void new VisibleCommands(() => ({ ...fake.session, output, prompt })).run("a", "ls");
    await vi.advanceTimersByTimeAsync(3000);
    expect(fake.typed).toEqual([]);
    Object.assign(prompt, { atPrompt: true, speaks: true });
    await vi.advanceTimersByTimeAsync(200);
    expect(fake.typed.at(-1)).toBe("ls\r");
  });

  it("types one that every shell understands where something else runs in PowerShell, like ssh", async () => {
    const inside = (after: string, exitCode: number) => async () => {
      const fake = fakeSession();
      const running = new VisibleCommands(() => ({ ...fake.session, prompt: { atPrompt: false, takesPastes: false, speaks: true, powershell: true } })).run("a", "ls");
      await vi.advanceTimersByTimeAsync(250);
      expect(fake.typed.at(-1)).toMatch(/^ls; echo "__TRON_DONE_[a-z0-9]+__\$\?"\r$/);
      fake.print(`$ ls; echo "${fake.marker()}$?"\r\nfile.txt\r\n${fake.marker()}${after}\r\n`);
      await expect(running).resolves.toEqual({ stdout: "file.txt", exitCode, running: false });
    };
    await inside("2", 2)();
    await inside("True", 0)();
    await inside("False", 1)();
  });

  describe("at the prompt of a shell that prints markers", () => {
    const START = (command: string) => `\x1b]1337;TronBlockStart;42;1;${encodeURIComponent(command)}\x07`;
    const END = (code: number) => `\x1b]1337;TronBlockEnd;42;1;${code};%2Ftmp\x07`;
    const PROMPT = "\x1b]1337;TronPrompt\x07";
    const atPrompt = (more = {}) => {
      const fake = fakeSession();
      const prompt = { atPrompt: true, takesPastes: true, ...more };
      return { ...fake, prompt, commands: new VisibleCommands(() => ({ ...fake.session, prompt })) };
    };

    it("types the command as it is and reads what stands between them", async () => {
      const t = atPrompt();
      const running = t.commands.run("a", "ls");
      await vi.advanceTimersByTimeAsync(100);
      expect(t.typed).toEqual(["\x15", "\x15", "ls\r"]);
      t.print(`ls\r\r\n${START("ls")}\x1b[32mfile.txt\x1b(B\x1b[m\r\n%${" ".repeat(79)}\r \r${END(2)}`);
      await vi.advanceTimersByTimeAsync(10);
      t.print(PROMPT);
      await expect(running).resolves.toEqual({ stdout: "file.txt", exitCode: 2, running: false });
      expect(t.hidden).toEqual([]);
    });

    it("pastes several lines, which cannot end the paste themselves", async () => {
      const t = atPrompt();
      void t.commands.run("a", "cat <<EOF\none\x1b[201~\nEOF\n");
      await vi.advanceTimersByTimeAsync(100);
      expect(t.typed.at(-1)).toBe("\x1b[200~cat <<EOF\rone[201~\rEOF\x1b[201~\r");
      const old = atPrompt({ takesPastes: false });
      void old.commands.run("a", "cat <<EOF\none\nEOF");
      await vi.advanceTimersByTimeAsync(700);
      expect(old.typed.at(-1)).toMatch(/^cat <<EOF\none\nEOF\nprintf '\\n__TRON_DONE_[a-z0-9]+__%d\\n' \$\?\r$/);
      // The prompt has just come, and says so a moment later.
      const slow = atPrompt({ takesPastes: false });
      void slow.commands.run("a", "echo one\necho two");
      await vi.advanceTimersByTimeAsync(100);
      expect(slow.typed).toEqual([]);
      slow.prompt.takesPastes = true;
      await vi.advanceTimersByTimeAsync(150);
      expect(slow.typed.at(-1)).toBe("\x1b[200~echo one\recho two\x1b[201~\r");
    });

    it("stops a program that still runs before the next command, but not one that has ended meanwhile", async () => {
      const t = atPrompt();
      const first = t.commands.run("a", "npm install");
      await vi.advanceTimersByTimeAsync(100);
      t.print(`${START("npm install")}working`);
      t.prompt.atPrompt = false;
      await vi.advanceTimersByTimeAsync(8_000);
      await expect(first).resolves.toMatchObject({ stdout: "working", running: true });
      t.typed.length = 0;
      t.prompt.atPrompt = true;
      void t.commands.run("a", "ls");
      await vi.advanceTimersByTimeAsync(100);
      expect(t.typed).toEqual(["\x15", "\x15", "ls\r"]);
    });

    it("clears a line that the shell could not read and left there", async () => {
      const t = atPrompt();
      const running = t.commands.run("a", "echo )");
      await vi.advanceTimersByTimeAsync(100);
      t.print("echo )\r\nfish: Unexpected ')'\r\n\x1b]1337;TronRefused\x07");
      await expect(running).resolves.toEqual({ stdout: "fish: Unexpected ')'", exitCode: 1, running: false });
      expect(t.typed.at(-1)).toBe("\x03");
    });
  });

  it("says so when the session does not exist", async () => {
    await expect(new VisibleCommands(() => undefined).run("gone", "ls")).resolves.toEqual({
      stdout: "",
      exitCode: 1,
      running: false,
      error: "No PTY session found",
    });
  });
});

describe("readableHistory", () => {
  it("keeps the last lines as plain text, without colours, markers or overwritten progress", () => {
    const history = "one\r\n\x1b[32mtwo\x1b[0m\r\n10%\r50%\r100%\r\nls; printf '\\n__TRON_DONE_ab12__%d\\n' $?\r\n\n__TRON_DONE_ab12__0\r\nthree\r\n";
    expect(readableHistory(history, 3)).toBe("100%\nls\nthree");
  });

  it("keeps a last line without a newline, which zsh moves out of the prompt's way", () => {
    const history = `lost${" ".repeat(80)}\r\r\x1b]1337;TronBlockEnd;1;1;0;%2F\x07\x1b]1337;TronPrompt\x07\r\x1b[J~ ❯ `;
    expect(readableHistory(history)).toBe("lost\n~ ❯ ");
  });

  it("says when there is nothing", () => {
    expect(readableHistory("")).toBe("(No terminal output yet)");
    expect(readableHistory("\x1b[2J\r\n")).toBe("(No output)");
  });
});
