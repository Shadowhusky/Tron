import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { ExecCapture }: typeof import("../../shared/execOutput.cjs") = require("../../shared/execOutput.cjs");
const { FAR_BEHIND }: typeof import("../../shared/outputBrake.cjs") = require("../../shared/outputBrake.cjs");
const { lastWords, SessionOutput }: typeof import("../../shared/sessionOutput.cjs") = require("../../shared/sessionOutput.cjs");

const ESC = "\x1b";

function session() {
  const sent: [string, number][] = [];
  const sizes: { cols: number; rows: number }[] = [];
  const shell = { pid: process.pid, cols: 40, rows: 5, pause: vi.fn(), resume: vi.fn(), resize: vi.fn<(cols: number, rows: number) => void>() };
  const output = new SessionOutput(shell, (data, at, size) => {
    sent.push([data, at]);
    sizes.push(size);
  });
  return { sent, sizes, shell, output, text: () => sent.map(([data]) => data).join("") };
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

  it("says for which size a piece was printed", () => {
    const { shell, sizes, output } = session();
    shell.resize.mockImplementation((cols, rows) => Object.assign(shell, { cols, rows }));
    output.push("x".repeat(20));
    output.resize(80, 24);
    output.resize(80, 24);
    output.push("y".repeat(20));
    output.flush();
    expect(sizes).toEqual([{ cols: 40, rows: 5 }, { cols: 80, rows: 24 }]);
    expect(shell.resize).toHaveBeenCalledOnce();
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

describe("a page that comes back", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const { HistoryStore }: typeof import("../../shared/sessionHistory.cjs") = require("../../shared/sessionHistory.cjs");
  const { drawingOf, historyToDraw, missedSince }: typeof import("../../shared/sessionOutput.cjs") = require("../../shared/sessionOutput.cjs");

  function shell() {
    const { output, text, sent, shell } = session();
    const histories = new HistoryStore(() => "/nowhere");
    histories.open("a", false);
    const print = (data: string) => {
      output.says.hear(histories.add("a", data));
      output.push(data);
    };
    return { output, shell, histories, print, text, sent, missed: (at: number) => missedSince(output, histories, "a", at), history: () => historyToDraw(output, histories.text("a")) };
  }

  it("gets exactly what was printed since", () => {
    const { print, missed } = shell();
    print("one ");
    print(`two ${ESC}]7501;state=wor`);
    print("king\x07three");
    expect(missed(4)).toMatchObject({ data: `two ${ESC}]7501;state=working\x07three`, at: 4 + 4 + 21 + 5 });
    expect(missed(33)).toMatchObject({ data: "e", at: 34 });
    expect(missed(34)).toMatchObject({ data: "", at: 34 });
  });

  it("gets nothing rather than something wrong", () => {
    const { output, histories, print, missed } = shell();
    print("x".repeat(60_000));
    print("y".repeat(60_000));
    expect(missed(10)).toBeNull();
    expect(missed(119_990)!.data).toBe("y".repeat(10));
    expect(missed(120_001)).toBeNull();
    // A picture is left out of the history.
    print(`${ESC}Pq${"~".repeat(40_000)}${ESC}\\after`);
    expect(missed(120_000)).toBeNull();
    output.flush();
    expect(missed(output.sent - 5)).toBeNull();
    const { sent } = output;
    print(" it");
    expect(missed(sent)!.data).toBe(" it");
    histories.replace("a", "z".repeat(50));
    expect(missed(sent)).toBeNull();
    expect(missedSince(undefined, histories, "a", 0)).toBeNull();
    expect(missed(NaN)).toBeNull();
  });

  it("gets the terminal, and what follows goes on behind it", () => {
    const { output, histories, print, sent } = shell();
    print("one\r\ntwo\r\n");
    const picture = drawingOf(output, histories, "a")!;
    expect(picture).toMatchObject({ cols: 40, rows: 5, at: 10, said: null });
    expect(picture.text).toMatch(/^one\r\ntwo\r\n/);
    print("three");
    vi.advanceTimersByTime(10);
    expect(sent.filter(([, at]) => at > 10)).toEqual([["three", 15]]);
    output.resize(30, 4);
    expect(drawingOf(output, histories, "a")).toMatchObject({ cols: 30, rows: 4, at: 15 });
    expect(drawingOf(undefined, histories, "gone")).toBeNull();
  });

  it("gets nothing twice while a marker of the agent is on its way", () => {
    const { output, histories, print, missed, sent } = shell();
    output.hideMarkers(true);
    print("ls; printf '\\n__TRON_DO");
    const before = sent.length;
    const picture = drawingOf(output, histories, "a")!;
    expect(picture.at).toBe(0);
    expect(missed(0)).toMatchObject({ data: "", at: 0 });
    print("NE_abc__%d\\n' $?\r\nfile\r\n");
    vi.advanceTimersByTime(200);
    expect(sent.slice(before)).toEqual([["ls\r\nfile\r\n", expect.any(Number)]]);
    expect(drawingOf(output, histories, "a")!.text).toMatch(/^ls\r\nfile\r\n/);
  });

  it("finds below what the session showed before what its new shell prints", () => {
    const { shell: first, output, print } = shell();
    print("\x1b[31mold\x1b[0m\r\n% vim\r\n\x1b[?1049hin vim");
    output.flush();
    const left = output.picture.left()!;
    const next = new SessionOutput({ ...first, cols: 20 }, () => {}, { left });
    next.push("% ");
    const { text, cols, rows } = next.draw()!;
    expect([cols, rows]).toEqual([20, 5]);
    expect(text).toBe("\x1b[0;31mold\x1b[m\r\n% vim\r\n% \r\n\r\n\x1b[3;3H");
    // A saved session that somebody opens goes above what the new shell has said already.
    next.startOver("before\r\n", "% ");
    expect(next.draw()!.text).toBe("before\r\n% \r\n\r\n\r\n\x1b[2;3H");
  });

  it("hears at the end of the history what the program in front has said and still holds", () => {
    const { output, histories, print, history } = shell();
    const said = () => {
      const [, note] = history().split("]1337;TronSays;");
      return note ? JSON.parse(decodeURIComponent(note.slice(0, -1))) : null;
    };
    print(`~ % ${ESC}]2;me@here: ~\x07`);
    expect(said()).toBeNull();
    print(`${ESC}]1337;TronBlockStart;12;3;claude\x07`);
    expect(JSON.parse(decodeURIComponent(drawingOf(output, histories, "a")!.said!))).toMatchObject({ command: { mark: "TronBlockStart;12;3;claude" } });
    expect(said()).toEqual({ command: { mark: "TronBlockStart;12;3;claude", ms: expect.any(Number) }, titles: [], reports: [] });
    print(`${ESC}]0;✳ Claude Code\x07${ESC}]7501;?\x07${ESC}]7501;state=idle:app=claude-code\x07${ESC}]0;Claude Code\x07`);
    print(`${ESC}]7501;state=working:app=claude-code\x07${ESC}]0;Push to ma`);
    print(`in\x07${ESC}]7501;state=blocked:id=task/1\x07`);
    expect(said()).toMatchObject({ titles: ["✳ Claude Code", "Push to main"], reports: ["state=working:app=claude-code", "state=blocked:id=task/1"] });
    print(`${ESC}]7501;state=clear:id=task\x07${ESC}]7501;state=done\x07`);
    expect(said().reports).toEqual(["state=done"]);
    print(`${ESC}]0;\x07`);
    expect(said().titles).toEqual([]);
    print(`${ESC}]1337;TronBlockEnd;12;3;0;%2Ftmp\x07${ESC}]2;me@here: ~\x07`);
    expect(said()).toBeNull();
    print(`${ESC}]0;⠋ tron\x07${ESC}]0;tron\x07`);
    expect(said().titles).toEqual(["⠋ tron", "tron"]);
    print(`${ESC}]133;A\x07`);
    expect(said()).toBeNull();
    print(`${ESC}]7501;state=working\x07${ESC}c`);
    expect(said()).toBeNull();
  });
});
