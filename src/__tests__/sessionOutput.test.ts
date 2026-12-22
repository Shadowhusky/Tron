import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { ExecCapture }: typeof import("../../shared/execOutput.cjs") = require("../../shared/execOutput.cjs");
const { FAR_BEHIND }: typeof import("../../shared/outputBrake.cjs") = require("../../shared/outputBrake.cjs");
const { lastWords, SessionOutput }: typeof import("../../shared/sessionOutput.cjs") = require("../../shared/sessionOutput.cjs");

const ESC = "\x1b";

function session() {
  const sent: [string, number][] = [];
  const shell = { pid: process.pid, pause: vi.fn(), resume: vi.fn() };
  const output = new SessionOutput(shell, (data, at) => sent.push([data, at]));
  return { sent, shell, output, text: () => sent.map(([data]) => data).join("") };
}

describe("the last words of a shell", () => {
  const at = (seconds: number, code: number) => lastWords({ code, startedAt: Date.now() - seconds * 1000, folder: "/tmp/gone" }).replaceAll(new RegExp(`${ESC}\\[\\d+m`, "g"), "").trim();
  it("say how it ended, and where it was started when it ended right away", () => {
    expect(at(60, 0)).toBe("[Process exited]");
    expect(at(60, 3)).toBe("[Process exited with code 3]");
    expect(at(1, 127)).toBe("[The shell ended right away with code 127]\r\nIt was started in /tmp/gone");
  });
});

describe("SessionOutput", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("sends the answer to a key press at once", () => {
    const { output, sent } = session();
    output.push("l");
    expect(sent).toEqual([["l", 1]]);
    vi.advanceTimersByTime(20);
    output.push("s");
    expect(sent).toEqual([["l", 1], ["s", 2]]);
  });

  it("sends the pieces of one screen update as one message", () => {
    const { output, sent } = session();
    output.push(`${ESC}[H`);
    for (let i = 0; i < 20; i++) output.push("x".repeat(1024));
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(3);
    expect(sent).toEqual([[`${ESC}[H` + "x".repeat(20 * 1024), 3 + 20 * 1024]]);
  });

  it("does not wait for a quiet moment that never comes", () => {
    const { output, sent } = session();
    for (let i = 0; i < 30; i++) {
      output.push(`${ESC}[mtick`);
      vi.advanceTimersByTime(1);
    }
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent.length).toBeLessThanOrEqual(5);
  });

  it("sends a flood in large messages, and nothing stays behind when the shell has to wait", () => {
    const { output, sent, shell } = session();
    output.push("$ ");
    output.brake.confirm("page", 2);
    let pushed = 2;
    while (!shell.pause.mock.calls.length) {
      output.push("y".repeat(1024));
      pushed += 1024;
    }
    expect(pushed).toBeGreaterThan(FAR_BEHIND);
    expect(sent.at(-1)![1]).toBe(pushed);
    expect(sent.length).toBeLessThan(8);
  });

  it("takes the marker behind an agent's command out, also when it arrives in halves", () => {
    const { output, sent, text } = session();
    output.hideMarkers(true);
    output.push("ls; printf '\\n__TRON_DO");
    vi.advanceTimersByTime(20);
    output.push("NE_abc123__%d\\n' $?\r\nfile.txt\r\n");
    vi.advanceTimersByTime(60);
    output.push("\r\n__TRON_DONE_abc123__0\r\n");
    output.hideMarkers(false);
    output.push("$ ");
    vi.advanceTimersByTime(20);
    expect(text()).not.toContain("__TRON");
    expect(text()).toContain("file.txt");
    expect(text().endsWith("$ ")).toBe(true);
    expect(sent.at(-1)![1]).toBe("ls; printf '\\n__TRON_DONE_abc123__%d\\n' $?\r\nfile.txt\r\n\r\n__TRON_DONE_abc123__0\r\n$ ".length);
  });

  it("shows what an agent's command prints even when it never pauses", () => {
    const { output, sent } = session();
    output.hideMarkers(true);
    for (let i = 0; i < 200; i++) {
      output.push("line\r\n");
      vi.advanceTimersByTime(1);
    }
    expect(sent.length).toBeGreaterThanOrEqual(3);
  });

  it("lets everything out when the shell ends", () => {
    const { output, shell, text } = session();
    output.push("a");
    output.brake.confirm("page", 1);
    output.push("b".repeat(FAR_BEHIND + 10));
    expect(shell.pause).toHaveBeenCalled();
    output.push("last words");
    output.end();
    expect(shell.resume).toHaveBeenCalled();
    expect(text().endsWith("last words")).toBe(true);
  });
});

describe("ExecCapture", () => {
  const sentinel = "__TRON_DONE_x1y2z3__";

  it("finds the exit code when the marker is cut anywhere", () => {
    const whole = `out\r\n\r\n${sentinel}127\r\n$ `;
    for (let cut = 0; cut < whole.length; cut++) {
      const capture = new ExecCapture(sentinel);
      const codes = [whole.slice(0, cut), whole.slice(cut)].map((part) => capture.add(part));
      expect(codes.find((code) => code !== null)).toBe(127);
      expect(capture.text).toBe(whole);
    }
  });

  it("keeps the beginning and the end of a flood", () => {
    const capture = new ExecCapture(sentinel);
    capture.add("first line\r\n");
    for (let i = 0; i < 5000; i++) capture.add("y".repeat(1024));
    expect(capture.add(`last line\r\n${sentinel}0\r\n`)).toBe(0);
    expect(capture.text.startsWith("first line")).toBe(true);
    expect(capture.text).toContain("last line");
    expect(capture.text.length).toBeLessThan(400_000);
  });
});
