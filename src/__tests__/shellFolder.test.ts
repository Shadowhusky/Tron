import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { folderInPrompt, ShellFolder }: typeof import("../../shared/shellFolder.cjs") =
  createRequire(import.meta.url)("../../shared/shellFolder.cjs");

const says = (pid: number, folder: string) => `\x1b]1337;TronBlockEnd;${pid};1;0;${encodeURIComponent(folder)}\x07`;

describe("ShellFolder", () => {
  it("asks the system once, and again after anything that could have changed the folder", async () => {
    const lookUp = vi.fn(async () => "/a");
    const folder = new ShellFolder(7, lookUp);
    await Promise.all([folder.get(), folder.get()]);
    folder.typed("cd b");
    await folder.get();
    expect(lookUp).toHaveBeenCalledTimes(1);
    folder.printed("a background job is done");
    await folder.get();
    expect(lookUp).toHaveBeenCalledTimes(2);
    folder.typed("\r");
    await folder.get();
    expect(lookUp).toHaveBeenCalledTimes(3);
  });

  it("believes the shell until the next Enter, and nobody who only sounds like it", async () => {
    const lookUp = vi.fn(async () => "/looked/up");
    const folder = new ShellFolder(7, lookUp);
    folder.printed(`${says(7, "/a")}${says(7, "/目录 it's")}$ `);
    folder.printed("more of the prompt");
    expect(await folder.get()).toBe("/目录 it's");
    folder.printed(says(8, "/etc"));
    expect(await folder.get()).toBe("/目录 it's");
    expect(lookUp).not.toHaveBeenCalled();
    folder.typed("\r");
    expect(await folder.get()).toBe("/looked/up");
  });

  it("keeps the shell's name for a linked folder while a program runs", async () => {
    // On Windows a temporary folder can have a short name, which the disk does not answer with.
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron-linked-")));
    const real = path.join(top, "real");
    const linked = path.join(top, "linked");
    fs.mkdirSync(path.join(real, "src"), { recursive: true });
    fs.symlinkSync(real, linked, "junction");
    let at = path.join(real, "src");
    const folder = new ShellFolder(7, async () => at);
    folder.printed(says(7, path.join(linked, "src")));
    expect(await folder.get()).toBe(path.join(linked, "src"));
    folder.typed("sleep 9\r");
    expect(await folder.get()).toBe(path.join(linked, "src"));
    // It has gone somewhere else since.
    at = top;
    folder.typed("\r");
    expect(await folder.get()).toBe(top);
    fs.rmSync(top, { recursive: true });
  });

  it("waits for a shell that says where it is, also while it starts, and once for a program that does not", async () => {
    vi.useFakeTimers();
    // The disk does not go by this clock.
    const disk = vi.spyOn(fs.promises, "realpath").mockRejectedValue(new Error("not there"));
    try {
      const lookUp = vi.fn(async () => "/looked/up");
      const folder = new ShellFolder(7, lookUp, { tells: true });
      const answer = async (ms: number, does?: () => void) => {
        const asked = Date.now();
        let took = 0;
        const known = folder.get().then((where) => ((took = Date.now() - asked), where));
        await vi.advanceTimersByTimeAsync(ms);
        does?.();
        await vi.advanceTimersByTimeAsync(5000);
        return [await known, Math.round(took / 100) * 100];
      };
      folder.typed("cd a\r");
      folder.printed("cd a\r\n");
      expect(await answer(1500, () => folder.printed(says(7, "/a")))).toEqual(["/a", 1500]);
      folder.typed("cd b\r");
      folder.printed("cd b\r\n");
      expect(await answer(300, () => folder.printed(says(7, "/b")))).toEqual(["/b", 300]);
      folder.typed("vim\r");
      folder.printed("~\r\n");
      expect(await answer(0)).toEqual(["/looked/up", 500]);
      folder.typed("\r");
      folder.printed("~\r\n");
      expect(await answer(0)).toEqual(["/looked/up", 100]);
      expect(lookUp).toHaveBeenCalledTimes(2);
    } finally {
      disk.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not remember an answer that something overtook", async () => {
    let answer: (folder: string) => void = () => {};
    const lookUp = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    const folder = new ShellFolder(7, lookUp);
    const first = folder.get();
    folder.printed("\r\n");
    answer("/old");
    expect(await first).toBe("/old");
    const second = folder.get();
    answer("/new");
    expect(await second).toBe("/new");
  });

  it("knows when the shell waits at its prompt, and whether it takes a paste", () => {
    const folder = new ShellFolder(42, async () => null, { tells: true });
    expect([folder.atPrompt, folder.takesPastes]).toEqual([false, false]);
    folder.printed("\x1b]1337;TronPrompt\x07$ \x1b[?2004h");
    expect([folder.atPrompt, folder.takesPastes]).toEqual([true, true]);
    folder.printed("ls\r\n\x1b[?2004l\x1b]1337;TronBlockStart;42;1;ls\x07file\r\n");
    expect([folder.atPrompt, folder.takesPastes]).toEqual([false, false]);
    folder.printed("more\r\n");
    expect(folder.atPrompt).toBe(false);
    folder.printed("\x1b]1337;TronBlockEnd;42;1;0;%2F\x07\x1b]1337;TronPrompt\x07$ ");
    expect(folder.atPrompt).toBe(true);
  });

  it("goes by the shell's last word, or where it was started, when the system does not know", async () => {
    const folder = new ShellFolder(42, async () => null, { tells: true, startedIn: "C:\\Users\\sam" });
    expect(await folder.get()).toBe("C:\\Users\\sam");
    folder.printed("\x1b]1337;TronBlockEnd;42;1;0;C%3A%5Cwork\x07\x1b]1337;TronPrompt\x07");
    // A program that runs there fills the screen and says nothing about folders.
    folder.typed("claude\r");
    folder.printed("\x1b]1337;TronBlockStart;42;2;claude\x07\x1b[2JWelcome\r\n");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
    expect(await folder.get()).toBe("C:\\work");
    vi.restoreAllMocks();
  });

  it("reads the prompt on Windows, where nobody else knows the folder", () => {
    const old = "PS C:\\Users\\sam> cd work\r\n";
    expect(folderInPrompt(`${old}\x1b[?25l\x1b[32mPS C:\\Users\\sam\\work>\x1b[0m \x1b[?25h`)).toBe("C:\\Users\\sam\\work");
    expect(folderInPrompt("C:\\Users\\sam>")).toBe("C:\\Users\\sam");
    expect(folderInPrompt(old)).toBe(null);
  });
});

interface Terminals {
  createSession(options: { cwd: string }, clientId: string, push: (channel: string, event: { data: string }) => void): { sessionId: string };
  writeToSession(id: string, data: string): void;
  getCwd(id: string): Promise<string | null>;
  cleanupAllServerSessions(): Promise<void>;
}

describe.runIf(process.platform !== "win32")("the folder right after a cd", () => {
  let home: string;
  let terminals: Terminals;

  beforeAll(async () => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tron-folder-")));
    fs.mkdirSync(path.join(home, "目录 it's/src"), { recursive: true });
    vi.spyOn(os, "homedir").mockReturnValue(home);
    vi.stubEnv("HOME", home);
    terminals = await vi.importActual<Terminals>("../../server/handlers/terminal");
  });
  afterAll(async () => {
    await terminals.cleanupAllServerSessions();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    // The shells may still write into it.
    await vi.waitFor(() => fs.rmSync(home, { recursive: true, force: true }), 5000);
  });

  for (const shell of ["/bin/zsh", "/bin/bash", "/bin/sh"]) {
    it.runIf(fs.existsSync(shell))(`is the new one in ${shell}`, async () => {
      vi.stubEnv("SHELL", shell);
      const said: string[] = [];
      const { sessionId } = terminals.createSession({ cwd: home }, "test", (_channel, { data }) => said.push(data));
      const type = (line: string) => terminals.writeToSession(sessionId, `${line}\r`);
      if (shell === "/bin/sh") {
        type("echo rea''dy");
        await vi.waitFor(() => expect(said.join("")).toContain("ready"));
      }

      type(`cd "目录 it's"`);
      expect(await terminals.getCwd(sessionId)).toBe(path.join(home, "目录 it's"));
      type("cd src");
      expect(await terminals.getCwd(sessionId)).toBe(path.join(home, "目录 it's/src"));
      type("cd; sleep 5");
      expect(await terminals.getCwd(sessionId)).toBe(home);
    });
  }
});
