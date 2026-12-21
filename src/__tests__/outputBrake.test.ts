import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { CAUGHT_UP, FAR_BEHIND, OutputBrake, ROUNDS, SILENT_MS }: typeof import("../../shared/outputBrake.cjs") =
  createRequire(import.meta.url)("../../shared/outputBrake.cjs");

const shell = (pid = process.pid) => ({ pid, pause: vi.fn(), resume: vi.fn() });

describe("OutputBrake", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("stops the shell when the page is far behind and goes on when it has caught up", () => {
    const pty = shell();
    const brake = new OutputBrake(pty);
    brake.confirm("page", brake.add(10));

    expect(brake.add(FAR_BEHIND)).toBe(FAR_BEHIND + 10);
    expect(pty.pause).not.toHaveBeenCalled();
    const total = brake.add(1);
    expect(pty.pause).toHaveBeenCalledTimes(1);

    brake.confirm("page", total - CAUGHT_UP);
    expect(pty.resume).not.toHaveBeenCalled();
    brake.confirm("page", total - CAUGHT_UP + 1);
    expect(pty.resume).toHaveBeenCalledTimes(1);
    expect(brake.waiting).toBe(false);
  });

  it("never waits for a page that has not confirmed anything, or for no page at all", () => {
    const pty = shell();
    const brake = new OutputBrake(pty);
    for (let i = 0; i < 50; i++) brake.add(FAR_BEHIND);
    expect(pty.pause).not.toHaveBeenCalled();
  });

  it("goes on when the waiting page is loaded again, and the new page counts from where it joined", () => {
    const pty = shell();
    const brake = new OutputBrake(pty);
    brake.confirm("page", brake.add(10));
    brake.add(FAR_BEHIND + 1);
    brake.forget("page");
    expect(pty.resume).toHaveBeenCalledTimes(1);

    const total = brake.add(5);
    brake.confirm("page", total);
    brake.add(FAR_BEHIND);
    expect(brake.waiting).toBe(false);
    brake.add(1);
    expect(brake.waiting).toBe(true);
  });

  it("follows the slowest of two screens", () => {
    const pty = shell();
    const brake = new OutputBrake(pty);
    const start = brake.add(10);
    brake.confirm("app", start);
    brake.confirm("phone", start);
    const total = brake.add(FAR_BEHIND + 1);
    brake.confirm("app", total);
    expect(brake.waiting).toBe(true);
    brake.forget("phone");
    expect(brake.waiting).toBe(false);
  });

  it("lets a stuck page slow the shell down but never stop it", () => {
    const pty = shell();
    const brake = new OutputBrake(pty);
    brake.confirm("page", brake.add(10));
    for (let round = 0; round < ROUNDS * 3; round++) {
      brake.add(FAR_BEHIND + 1);
      expect(brake.waiting).toBe(true);
      vi.advanceTimersByTime(SILENT_MS + 100);
      expect(brake.waiting).toBe(false);
    }
  });

  it("gives up a silent screen when its connection can be cut", () => {
    const pty = shell();
    const gone = vi.fn();
    const brake = new OutputBrake(pty, gone);
    brake.confirm("phone", brake.add(10));
    for (let round = 1; round <= ROUNDS; round++) {
      brake.add(FAR_BEHIND + 1);
      expect(brake.waiting).toBe(true);
      vi.advanceTimersByTime(SILENT_MS + 100);
      expect(brake.waiting).toBe(false);
      expect(gone).toHaveBeenCalledTimes(round === ROUNDS ? 1 : 0);
    }
    expect(gone).toHaveBeenCalledWith("phone");
    brake.add(FAR_BEHIND * 3);
    expect(brake.waiting).toBe(false);
  });

  it("takes a slow screen that still answers for alive", () => {
    const pty = shell();
    const gone = vi.fn();
    const brake = new OutputBrake(pty, gone);
    let drawn = brake.add(10);
    brake.confirm("phone", drawn);
    brake.add(FAR_BEHIND + 1);
    for (let i = 0; i < 15; i++) {
      vi.advanceTimersByTime(SILENT_MS - 200);
      brake.confirm("phone", (drawn += CAUGHT_UP));
    }
    expect(brake.waiting).toBe(true);
    expect(gone).not.toHaveBeenCalled();
  });

  it("ignores numbers that cannot be right", () => {
    const pty = shell();
    const brake = new OutputBrake(pty);
    brake.confirm("page", Number.NaN);
    brake.confirm("page", brake.add(10));
    brake.confirm("page", Number.MAX_SAFE_INTEGER);
    brake.confirm("page", 0);
    brake.add(FAR_BEHIND + 1);
    expect(brake.waiting).toBe(true);
  });

  it("stays off once the shell is closing", () => {
    const pty = shell();
    const brake = new OutputBrake(pty);
    brake.confirm("page", brake.add(10));
    brake.add(FAR_BEHIND + 1);
    brake.release();
    expect(pty.resume).toHaveBeenCalledTimes(1);
    brake.add(FAR_BEHIND * 2);
    expect(pty.pause).toHaveBeenCalledTimes(1);
  });

  it("goes on at once when the shell ended while it had to wait", async () => {
    const child = spawn(process.execPath, ["-e", ""]);
    vi.useRealTimers();
    await new Promise((done) => child.once("exit", done));
    vi.useFakeTimers();
    const pty = shell(child.pid!);
    const brake = new OutputBrake(pty);
    brake.confirm("page", brake.add(10));
    brake.add(FAR_BEHIND + 1);
    vi.advanceTimersByTime(60);
    expect(pty.resume).toHaveBeenCalledTimes(1);
  });

  it("does not take an SSH session, which has no process here, for ended", () => {
    const pty = shell(-1001);
    const brake = new OutputBrake(pty);
    brake.confirm("page", brake.add(10));
    brake.add(FAR_BEHIND + 1);
    vi.advanceTimersByTime(500);
    expect(brake.waiting).toBe(true);
  });
});
