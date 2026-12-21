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

  it("reads the prompt on Windows, where nobody else knows the folder", () => {
    const old = "PS C:\\Users\\sam> cd work\r\n";
    expect(folderInPrompt(`${old}\x1b[?25l\x1b[32mPS C:\\Users\\sam\\work>\x1b[0m \x1b[?25h`)).toBe("C:\\Users\\sam\\work");
    expect(folderInPrompt("C:\\Users\\sam>")).toBe("C:\\Users\\sam");
    expect(folderInPrompt(old)).toBe(null);
  });
});

interface Terminals {
  createSession(options: { cwd: string }, clientId: string, push: () => void): { sessionId: string };
  writeToSession(id: string, data: string): void;
  getCwd(id: string): Promise<string | null>;
  cleanupAllServerSessions(): void;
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
  afterAll(() => {
    terminals.cleanupAllServerSessions();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
  });

  for (const shell of ["/bin/zsh", "/bin/sh"]) {
    it.runIf(fs.existsSync(shell))(`is the new one in ${shell}`, async () => {
      vi.stubEnv("SHELL", shell);
      const { sessionId } = terminals.createSession({ cwd: home }, "test", () => {});
      const type = (line: string) => terminals.writeToSession(sessionId, `${line}\r`);
      type("echo ready");
      await vi.waitFor(async () => expect(await terminals.getCwd(sessionId)).toBe(home));

      type(`cd "目录 it's"`);
      expect(await terminals.getCwd(sessionId)).toBe(path.join(home, "目录 it's"));
      type("cd src");
      expect(await terminals.getCwd(sessionId)).toBe(path.join(home, "目录 it's/src"));
      type("cd; sleep 5");
      expect(await terminals.getCwd(sessionId)).toBe(home);
    });
  }
});
