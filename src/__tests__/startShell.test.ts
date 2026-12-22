import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import * as pty from "node-pty";
import { startShell } from "../../shared/startShell.cjs";

const windows = process.platform === "win32";
const SHELL = windows ? path.join(process.env.SystemRoot!, "System32", "cmd.exe") : "/bin/sh";

function open() {
  const shell = startShell(pty, SHELL, [], { cols: 80, rows: 24, cwd: os.homedir(), env: process.env as Record<string, string> });
  const seen = { out: "", ended: 0 };
  shell.onData((data) => (seen.out += data));
  shell.onExit(() => seen.ended++);
  return { shell, seen };
}

/** What node-pty keeps to itself on Windows. */
type Inside = { _agent: { _useConptyDll: boolean; _conoutSocketWorker: { _worker: { threadId: number } } } };

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe("startShell", { timeout: 60_000 }, () => {
  it("ends what runs in the shell too, and can be told so twice", async () => {
    const { shell, seen } = open();
    shell.write(`"${process.execPath}" -e "console.log('pid=' + process.pid + ';'); setInterval(() => {}, 1000)"\r`);
    const pid = () => Number(/pid=(\d+);/.exec(seen.out)?.[1]);
    await expect.poll(pid, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(isAlive(pid())).toBe(true);
    shell.kill();
    shell.kill();
    shell.resize(100, 40);
    await expect.poll(() => isAlive(pid()), { timeout: 15_000 }).toBe(false);
    await expect.poll(() => seen.ended, { timeout: 15_000 }).toBe(1);
  });

  it.runIf(windows)("uses the newer console, and keeps no thread for a shell that ended by itself", async () => {
    const { shell, seen } = open();
    const { _useConptyDll: newer, _conoutSocketWorker: reader } = (shell as unknown as Inside)._agent;
    expect(newer).toBe(process.env.TRON_CONSOLE !== "system");
    shell.write("exit\r");
    await expect.poll(() => seen.ended, { timeout: 30_000 }).toBe(1);
    await expect.poll(() => reader._worker.threadId, { timeout: 10_000 }).toBe(-1);
    // It has asked what the terminal can do and got its answer, and neither reaches anybody else.
    expect(seen.out).not.toMatch(/\x1b\[c|62;4;9;22/); // eslint-disable-line no-control-regex
    shell.kill();
    shell.resize(100, 40);
  });
});
