import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { HistoryStore, MOST, SessionHistory }: typeof import("../../shared/sessionHistory.cjs") =
  createRequire(import.meta.url)("../../shared/sessionHistory.cjs");

const ESC = "\x1b";

describe("SessionHistory", () => {
  it("never begins or ends inside a control sequence, however the output is cut up", () => {
    let seed = 7;
    const random = (most: number) => (seed = (seed * 48271) % 2147483647) % most;
    const kinds = [
      () => `${ESC}[${random(256)};${random(9)}m`,
      () => `${ESC}[?25l`,
      () => `${ESC}]0;title ${random(1000)}\x07`,
      () => `${ESC}]8;;https://example.com/${random(1000)}${ESC}\\`,
      () => `${ESC}P$q m${ESC}\\`,
      () => `${ESC}(B`,
      () => `${ESC}7`,
      () => "😀",
      () => "\r\n",
    ];
    const whole = new Set([0]);
    let printed = "";
    const print = (text: string) => {
      printed += text;
      whole.add(printed.length);
    };
    while (printed.length < MOST * 1.6) {
      for (const letter of "text ".repeat(random(4))) print(letter);
      print(kinds[random(kinds.length)]());
    }

    const history = new SessionHistory();
    for (let at = 0; at < printed.length; ) {
      let next = at + 1 + random(3000);
      if (/[\ud800-\udbff]/.test(printed[next - 1])) next++;
      history.add(printed.slice(at, next));
      at = next;
      const start = printed.slice(0, at).lastIndexOf(history.text);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(whole.has(start)).toBe(true);
      expect(whole.has(start + history.whole.length)).toBe(true);
    }
    expect(history.text.length).toBeLessThanOrEqual(MOST + 32);
    expect(history.text.length).toBeGreaterThan(MOST * 0.8);
  });

  it("hands out the start of a sequence, so that its end fits when it arrives", () => {
    const history = new SessionHistory();
    expect(history.add(`red ${ESC}[3`)).toBe("red ");
    expect(history.whole).toBe("red ");
    expect(history.text).toBe(`red ${ESC}[3`);
    expect(history.add("1mapple")).toBe(`${ESC}[31mapple`);
    expect(history.text).toBe(`red ${ESC}[31mapple`);
  });

  it("leaves out pictures and copied text, also while they arrive", () => {
    for (const [begin, end] of [[`${ESC}Pq`, `${ESC}\\`], [`${ESC}]1337;File=inline=1:`, "\x07"], [`${ESC}]52;c;`, `${ESC}\\`]]) {
      const history = new SessionHistory();
      history.add(`before\r\n${begin}`);
      for (let i = 0; i < 60; i++) history.add("QUJD".repeat(256));
      expect(history.text).toBe(`before\r\n${begin.slice(0, 2)}`);
      history.add(`QUJD${end}after`);
      expect(history.text.replace(`${ESC}\\`, "")).toBe("before\r\nafter");
    }
  });

  it("loses only the oldest part of a long text that came at once", () => {
    const history = new SessionHistory("0123456789".repeat(MOST / 10));
    history.add("!");
    expect(history.text.length).toBeGreaterThan(MOST * 0.8);
    expect(history.text.endsWith("789!")).toBe(true);
  });
});

describe("HistoryStore", () => {
  let folder: string;
  let store: InstanceType<typeof HistoryStore>;
  const read = (id: string) => fs.readFileSync(path.join(folder, `${id}.txt`), "utf-8");
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  };

  const until = async (done: () => boolean) => {
    while (!done()) await new Promise((resolve) => setImmediate(resolve));
  };
  /** A write waits until the returned function is called. */
  const slowDisk = () => {
    const open = fs.promises.open;
    let start: (() => void) | undefined;
    vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => (start = resolve));
      return open(...args);
    });
    return async () => {
      await until(() => !!start);
      start!();
      await until(() => fs.readdirSync(folder).some((name) => name.endsWith(".tmp")));
      await until(() => !fs.readdirSync(folder).some((name) => name.endsWith(".tmp")));
    };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tron-history-")), "terminal-history");
    store = new HistoryStore(() => folder);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fs.rmSync(path.dirname(folder), { recursive: true, force: true });
  });

  it("writes only after a change, at most every two seconds and under 50 KB a second", async () => {
    const sizes: number[] = [];
    const writeFile = async (text: string) => void sizes.push(Buffer.byteLength(text));
    vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
    vi.spyOn(fs.promises, "open").mockResolvedValue({ writeFile, sync: async () => {}, close: async () => {} } as never);
    vi.spyOn(fs, "renameSync").mockReturnValue();

    store.add("a", "one");
    await pass(300);
    await pass(10_000);
    expect(sizes).toEqual([3]);

    for (const [busy, text] of [[["a"], "x"], [["a", "b"], "好"]] as const) {
      sizes.length = 0;
      for (let i = 0; i < 200; i++) {
        for (const id of busy) store.add(id, text.repeat(20_000));
        await pass(500);
      }
      expect(sizes.reduce((sum, size) => sum + size) / 100).toBeLessThan(50_000);
      expect(sizes.length).toBeGreaterThan(10);
      expect(sizes.length).toBeLessThanOrEqual(50);
    }
  });

  it("saves what has been printed a moment ago, and has yet to reach the screens", () => {
    const { SessionOutput }: typeof import("../../shared/sessionOutput.cjs") = createRequire(import.meta.url)("../../shared/sessionOutput.cjs");
    const output = new SessionOutput({ pid: 0, cols: 40, rows: 5, pause() {}, resume() {}, resize() {} }, () => {});
    store.open("a");
    store.keepPicture("a", () => output.left());
    for (const data of ["$ echo kept\r\n", "kept\r\n"]) {
      store.add("a", data);
      output.push(data);
    }
    store.saveAll();
    expect(read("a")).toContain("kept\r\nkept");
    output.end();
  });

  it("saves everything at once, and a slow write from before does not undo it", async () => {
    const goOn = slowDisk();
    store.add("a", "old");
    await pass(300);
    store.add("a", " and new");
    store.saveAll();
    expect(read("a")).toBe("old and new");
    await goOn();
    expect(read("a")).toBe("old and new");
    expect(fs.readdirSync(folder)).toEqual(["a.txt"]);
  });

  it("leaves nothing of a session that was closed while it was being written", async () => {
    const goOn = slowDisk();
    store.add("a", "secret");
    await pass(300);
    store.remove("a");
    await goOn();
    expect(fs.readdirSync(folder)).toEqual([]);
    expect(store.text("a")).toBe("");
  });

  it("goes on with a file of the last run, and never writes a session that stays in memory", () => {
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "a.txt"), `earlier ${ESC}[3`);
    store.open("a");
    store.add("a", "now");
    store.open("ssh", false);
    store.add("ssh", "from elsewhere");
    store.closeAll();
    expect(read("a")).toBe("earlier now");
    expect(fs.readdirSync(folder)).toEqual(["a.txt"]);
    expect(store.text("a")).toBe("earlier now");
  });

  it("clears out what nobody came back to", () => {
    fs.mkdirSync(folder);
    const day = 24 * 60 * 60 * 1000;
    const left = (id: number, daysAgo: number) => {
      const file = path.join(folder, `${id}.txt`);
      fs.writeFileSync(file, "x");
      fs.utimesSync(file, new Date(), new Date(Date.now() - daysAgo * day - id * 1000));
    };
    for (let i = 0; i < 60; i++) left(i, i < 41 ? 20 : 31);
    store.tidy();
    expect(store.stats()).toEqual({ fileCount: 41, totalBytes: 41 });
    for (let i = 0; i < 310; i++) left(i, 1);
    store.tidy();
    expect(store.stats().fileCount).toBe(300);
    expect(store.clearFiles()).toEqual({ deletedCount: 300 });
  });
});
