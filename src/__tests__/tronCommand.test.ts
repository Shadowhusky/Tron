import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { windows } from "./fixtures/shells";

const require = createRequire(import.meta.url);
const { TronCommand, keyOf }: typeof import("../../shared/tronCommand.cjs") = require("../../shared/tronCommand.cjs");
const { COMMAND, writeCommand, withCommand }: typeof import("../../shared/commandFile.cjs") = require("../../shared/commandFile.cjs");
const { parse } = require("../../shared/tron.cjs") as { parse: (words: string[]) => Record<string, unknown> };
const { ProgramSays }: typeof import("../../shared/programSays.cjs") = require("../../shared/programSays.cjs");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "tron command "));
const bin = path.join(base, "it's a \"bin\" $HOME".replace(/"/g, windows ? "" : '"'));
fs.mkdirSync(bin);
writeCommand(bin);
afterAll(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Terminals without a shell: what they show is given, and what is typed there is kept. */
class Terminal {
  readonly says = new ProgramSays();
  shows = "";
  typed = "";
  takesPastes = true;
  readonly session = {
    shell: { pid: -1, onData: () => ({ dispose() {} }) },
    type: (data: string) => void (this.typed += data),
    output: { says: this.says, openedAt: 0, printedAt: 0, hideMarkers() {}, picture: { read: () => this.shows, takesPastes: true } },
    prompt: { speaks: true, atPrompt: true, takesPastes: true, powershell: false },
  };
  start = (command: string) => this.says.hear(`\x1b]1337;TronBlockStart;1;1;${encodeURIComponent(command)}\x07`);
  end = (code: number) => this.says.hear(`\x1b]1337;TronBlockEnd;1;1;${code};\x07`);
}

let terminals: Map<string, Terminal>;
let tron: InstanceType<typeof TronCommand>;
let told: { step: string; ask: { id: string; n: number; [more: string]: unknown } }[];
/** What somebody says when they are asked. */
let says: string | null;
beforeEach(() => {
  terminals = new Map([["one", new Terminal()], ["other", new Terminal()]]);
  told = [];
  says = "allow";
  tron = new TronCommand(
    (id) => terminals.get(id)?.session as never,
    (step, ask) => {
      told.push({ step, ask: ask as never });
      const { id, n } = ask;
      if (step === "asks" && says) setTimeout(() => tron.hear("asks", { id, n, answer: says }));
      if (step !== "acts") return;
      const { what } = ask as { what: string };
      const opened = `new ${terminals.size}`;
      if (what === "open") terminals.set(opened, new Terminal());
      if (what === "close") terminals.delete((ask as unknown as { child: string }).child);
      setTimeout(() => tron.hear("acts", { id, n, answer: what === "open" ? { id: opened } : {} }));
    },
  );
  return () => tron.close();
});

/** Runs the command itself, in the environment of a session. */
function use(words: string[], { from = "one", env = tron.environment(from) as Record<string, string>, cwd = base } = {}) {
  // On Windows its file can only be started by a shell, which has rules of its own for quotes. See the last test here.
  const [file, args] = windows ? [process.execPath, [COMMAND, ...words]] : [path.join(bin, "tron"), words];
  return new Promise<{ out: string; err: string; code: number }>((done) =>
    execFile(file, args, { env: { ...process.env, ...env }, cwd }, (error, out, err) => done({ out: out.trim(), err: err.trim(), code: Number(error?.code ?? 0) })));
}
const asked = () => told.filter(({ step }) => step === "asks").map(({ ask }) => ask.what);

describe("the tron command", () => {
  it("opens a terminal, types the command there, and waits for its end", async () => {
    const running = use(["run", "--wait", "npm test"]);
    await expect.poll(() => terminals.get("new 2")?.typed, { timeout: 10_000 }).toBe("npm test\r");
    const child = terminals.get("new 2")!;
    child.start("npm test");
    child.shows = "2 failed";
    child.end(3);
    expect(await running).toMatchObject({ out: "2 failed\n[ended with code 3 after 1 s]", code: 3 });
    expect(await use(["list"])).toMatchObject({ out: "1  npm test  [ended with code 3 after 1 s]", code: 0 });
  });

  it("knows what an agent there does", { timeout: 60_000 }, async () => {
    await use(["run", "--name", "docs", "claude"]);
    const child = terminals.get("new 2")!;
    expect((await use(["read", "docs"])).out).toBe("[nothing runs there]");
    child.start("claude");
    child.says.hear("\x1b]0;✳ write the docs\x07");
    expect((await use(["list"])).out).toBe("1  docs  [is waiting for its next message]");
    child.says.hear("\x1b]0;◐ write the docs\x07");
    expect((await use(["list"])).out).toBe("1  docs  [is working]");
    const waiting = use(["wait", "docs"]);
    await new Promise((done) => setTimeout(done, 600));
    child.shows = "Done.";
    child.says.hear("\x1b]0;✳ write the docs\x07");
    expect(await waiting).toMatchObject({ out: "Done.\n[is waiting for its next message]", code: 0 });
    // A Return that comes with a paste would be a part of it.
    await use(["type", "docs", "one\ntwo"]);
    expect(child.typed).toBe("claude\r\x1b[200~one\rtwo\x1b[201~\r");
    await use(["type", "--no-return", "docs", "yes"]);
    await use(["press", "1", "up", "ctrl+c", "x"]);
    expect(child.typed.endsWith("\ryes\x1b[A\x03x")).toBe(true);
  });

  it("says so when it takes too long, and when a text did not show", async () => {
    await use(["run", "sleep 9"]);
    const child = terminals.get("new 2")!;
    child.start("sleep 9");
    child.shows = "ready";
    expect(await use(["wait", "1", "--timeout", "1"])).toMatchObject({ code: 124, err: "Not yet after 1 s. To wait on: tron wait 1" });
    expect(await use(["wait", "1", "--until", "read"])).toMatchObject({ code: 0 });
    child.end(0);
    expect(await use(["wait", "1", "--until", "never"])).toMatchObject({ code: 1, err: 'It ended, and "never" did not show.' });
  });

  it("asks each time until somebody says always, and not about what does no harm", async () => {
    await use(["run", "npm start"]);
    says = "always";
    await use(["type", "1", "x"]);
    expect(asked()).toEqual(["open", "type"]);
    expect(told.filter(({ step }) => step === "gone")).toHaveLength(2);
    await use(["press", "1", "ctrl+c"]);
    await use(["open", "http://localhost:3000/a"]);
    fs.writeFileSync(path.join(base, "a.txt"), "");
    await use(["open", "a.txt:7"]);
    expect(told.at(-1)).toMatchObject({ step: "acts", ask: { what: "show", file: path.join(fs.realpathSync(base), "a.txt"), line: 7 } });
    expect(asked()).toHaveLength(2);
    // The page decides whether that still holds for this one.
    await use(["open", "https://example.org/?q=1"]);
    expect(told.filter(({ step }) => step === "asks").at(-1)?.ask).toMatchObject({ what: "show", url: "https://example.org/?q=1", isTrusted: true });
    await use(["close", "1"]);
    expect(terminals.has("new 2")).toBe(false);
    expect(await use(["read", "1"])).toMatchObject({ code: 1, err: "Terminal 1 is closed. None is open." });
  });

  it("does nothing when somebody says no, or nobody can be asked", async () => {
    says = "deny";
    expect(await use(["run", "npm start"])).toMatchObject({ code: 1, err: "Somebody said no to that in Tron. Do not try it another way, ask them." });
    says = null;
    const waiting = use(["run", "npm start"]);
    await expect.poll(() => tron.undecided("one"), { timeout: 10_000 }).toMatchObject([{ what: "open", command: "npm start" }]);
    expect(tron.undecided("other")).toEqual([]);
    const { ask } = told.at(-1)!;
    // Only for that question, and from where it was asked.
    tron.hear("acts", { id: "one", n: ask.n, answer: { id: "other" } });
    tron.hear("asks", { id: "other", n: ask.n, answer: "allow" });
    expect(tron.undecided("one")).toHaveLength(1);
    tron.hear("asks", { id: "one", n: ask.n, answer: null });
    expect((await waiting).err).toMatch(/Tron has no window open, so nobody could allow or see that\.$/);
    expect(terminals.size).toBe(2);
  });

  it("is over when nobody waits for it any more", async () => {
    says = null;
    const { TRON_PANE: pane, TRON_DOOR: door } = tron.environment("one");
    const caller = net.connect(door, () => caller.write(`${JSON.stringify({ pane, does: "run", command: "x", cwd: base })}\n`));
    await expect.poll(() => tron.undecided("one").length, { timeout: 10_000 }).toBe(1);
    caller.destroy();
    await expect.poll(() => tron.undecided("one").length, { timeout: 10_000 }).toBe(0);
    expect(told.at(-1)?.step).toBe("gone");
  });

  it("reaches only what was opened from the same terminal", async () => {
    await use(["run", "--name", "mine", "x"]);
    for (const which of ["1", "mine"]) expect(await use(["read", which], { from: "other" })).toMatchObject({ code: 1, err: `There is no terminal "${which}" that was opened from here. None is open.` });
    expect(await use(["read", "2"])).toMatchObject({ code: 1, err: 'There is no terminal "2" that was opened from here. Open: 1 (mine)' });
    const env = tron.environment("one");
    tron.ended("one");
    expect(await use(["list"], { env })).toMatchObject({ code: 1, err: "This terminal does not belong to a Tron that is running." });
    expect(await use(["list"], { env: { TRON_PANE: "guess", TRON_DOOR: env.TRON_DOOR } })).toMatchObject({ code: 1 });
    expect(await use(["list"], { env: { TRON_PANE: "", TRON_DOOR: "" } })).toMatchObject({ code: 4, err: "This is no terminal of Tron, so there is nothing to open one beside." });
    expect(await use(["list"], { env: { ...env, TRON_DOOR: `${env.TRON_DOOR}x` } })).toMatchObject({ code: 4, err: "Tron does not answer. It may have been restarted: open a new terminal." });
  });
});

describe.skipIf(!windows)("on Windows", () => {
  const all = (file: string, words: string[], options: object = {}) =>
    new Promise<string>((done) => execFile(file, words, { env: { ...process.env, ...tron.environment("one") }, ...options }, (_, out, err) => done(`${out}${err}`.trim())));
  it("is there for the shells of Windows and for the one of Git", async () => {
    await use(["run", "--name", "a b", "x"]);
    expect(await all("cmd.exe", [`/d /s /c ""${path.join(bin, "tron.cmd")}" read "a b""`], { windowsVerbatimArguments: true })).toBe("[nothing runs there]");
    const git = "C:\\Program Files\\Git\\bin\\bash.exe";
    if (!fs.existsSync(git)) return;
    // It would make a path of a word like this one.
    const script = `PATH="$PATH:$(cygpath -u "$TRON_BIN")"; tron type 1 /compact; tron read 1`;
    expect(await all(git, ["-c", script], { env: { ...process.env, ...tron.environment("one"), TRON_BIN: bin } })).toBe("[nothing runs there]");
    expect(terminals.get("new 2")!.typed).toBe("x\r/compact\r");
  });
});

describe("the words of the command", () => {
  const line = (...words: string[]) => parse(words);
  it("reads options up to the command, and leaves those of the command alone", () => {
    expect(line("run", "npm run dev && echo done")).toMatchObject({ does: "run", command: "npm run dev && echo done" });
    expect(line("run", "--wait", "--name", "the docs", "npm run dev -- --port 1")).toMatchObject({ waits: true, name: "the docs", command: "npm run dev -- --port 1" });
    expect(line("run", "--until=ready in", "--", "--strange")).toMatchObject({ until: "ready in", command: "--strange" });
    expect(line("run", "ls", "--wait")).toMatchObject({ command: "ls --wait" });
    expect(line("run", "ls", "--wait").waits).toBeUndefined();
    expect(line("wait", "2", "--until", "ready", "--timeout", "5")).toMatchObject({ which: "2", until: "ready", timeout: 5 });
    expect(line("type", "2", "--not an option of tron")).toMatchObject({ which: "2", text: "--not an option of tron", isDone: true });
    expect(line("press", "2", "ctrl+c", "enter")).toMatchObject({ which: "2", keys: ["ctrl+c", "enter"] });
    expect(line("open", "a b.txt")).toMatchObject({ place: "a b.txt" });
    expect(line()).toEqual({ does: "help" });
    expect(line("run", "--help")).toEqual({ does: "help" });
  });

  it.skipIf(windows)("keeps several words as they were quoted", () => {
    expect(line("run", "grep", "it's", "a b", "$HOME").command).toBe("grep 'it'\\''s' 'a b' '$HOME'");
  });

  it("says what is missing", () => {
    expect(line("run", "--fast", "x")).toEqual({ problem: "There is no option --fast. See: tron help" });
    expect(line("read", "1", "--lines", "many")).toEqual({ problem: "--lines takes a number." });
    expect(line("type", "1")).toHaveProperty("problem");
    expect(line("press", "1")).toHaveProperty("problem");
  });

  it("knows keys by the names that people give them", () => {
    expect(["ctrl+c", "Ctrl-C", "^c", "Escape", "enter", "shift+tab", "y", "nope"].map(keyOf)).toEqual(["\x03", "\x03", "\x03", "\x1b", "\r", "\x1b[Z", "y", undefined]);
  });

  it("stands last on the path, so that another program of that name stays the one that people know", () => {
    const name = windows ? "Path" : "PATH";
    expect(withCommand({ [name]: ["/a", bin, "/b"].join(path.delimiter) }, bin)).toEqual({ [name]: ["/a", "/b", bin].join(path.delimiter), TRON_BIN: bin });
  });
});
