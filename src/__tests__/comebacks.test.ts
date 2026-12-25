import { afterAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as pty from "node-pty";
import shellIntegration from "../../shared/shellIntegration.cjs";
import { ShellFolder } from "../../shared/shellFolder.cjs";
import { startShell } from "../../shared/startShell.cjs";
import { posix, shellsOf, windows, type Kind } from "./fixtures/shells";

const require = createRequire(import.meta.url);
const { Comebacks }: typeof import("../../shared/comebacks.cjs") = require("../../shared/comebacks.cjs");
const { ProgramSays }: typeof import("../../shared/programSays.cjs") = require("../../shared/programSays.cjs");
const { programsOn }: typeof import("../../shared/programsOn.cjs") = require("../../shared/programsOn.cjs");
const { SessionOutput }: typeof import("../../shared/sessionOutput.cjs") = require("../../shared/sessionOutput.cjs");
const { Sequences }: typeof import("../../shared/sequences.cjs") = require("../../shared/sequences.cjs");
const { typeAtPrompt }: typeof import("../../shared/shellStart.cjs") = require("../../shared/shellStart.cjs");

// Real shells and programs in a terminal, each with a home of its own.

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron comebacks ")));
afterAll(() => {
  try {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    if (!windows) throw error;
  }
});

/** Notes how it was started. With `--report` it leaves the words that follow as the ones that bring it back. With `--runs` another one of it does all that, and after `--both` it does so too. */
const PROGRAM = `
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const [, own, ...args] = process.argv;
fs.appendFileSync(require("node:path").join(__dirname, "starts.log"), JSON.stringify({ args, cwd: process.cwd() }) + "\\n");
const at = args.indexOf("--report");
if (at >= 0 && args[0] !== "--runs") {
  const words = [...(args[0] === "--both" ? ["outer"] : []), ...args.slice(at + 1)];
  const body = "pid=" + process.pid + ":time=" + Math.floor(Date.now() / 1000) + ":" + (words.length ? "argv=" + words.map((word) => Buffer.from(word).toString("base64")) : "clear=1");
  process.stdout.write("\\x1b]7577;" + body + ":mac=" + createHash("sha256").update(body + ":" + process.env.OSC7577_TOKEN).digest("hex") + "\\x07");
}
if (/--runs|--both/.test(args[0])) require("node:child_process").spawn(process.execPath, [own, ...args.slice(1)], { stdio: "inherit" });
setTimeout(() => {}, 60_000);
`;

/** Notes on the disk which conversation it has, as Claude Code does. */
const CLAUDE = `
const fs = require("node:fs");
const path = require("node:path");
const [, own, id] = process.argv;
const write = (file, text) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
write(path.join(path.dirname(own), "projects", "work", id + ".jsonl"), "{}");
write(path.join(path.dirname(own), "sessions", process.pid + ".json"), JSON.stringify({ sessionId: id, cwd: process.cwd(), kind: "interactive" }));
setTimeout(() => {}, 60_000);
`;

type Session = ReturnType<ConstructorParameters<typeof Comebacks>[1]>;

/** What a page answers by itself: fish waits for the first two, PowerShell for the last. */
const ANSWERS = [["\x1b[c", "\x1b[?62;22c"], ["\x1b[0c", "\x1b[?62;22c"], ["\x1b[6n", "\x1b[1;1R"]];

class Place {
  readonly home: string;
  readonly program: string;
  readonly file: string;
  private term?: pty.IPty;
  private comebacks?: InstanceType<typeof Comebacks>;

  constructor(name: string) {
    this.home = path.join(base, name);
    fs.mkdirSync(path.join(this.home, "my work"), { recursive: true });
    this.program = path.join(this.home, "program.cjs");
    this.file = path.join(this.home, "comebacks.json");
    fs.writeFileSync(this.program, PROGRAM);
    for (const file of [".zshrc", ".bashrc", ".bash_profile"]) fs.writeFileSync(path.join(this.home, file), "");
  }

  get starts(): { args: string[]; cwd: string }[] {
    const log = path.join(this.home, "starts.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  }

  get kept(): object | undefined {
    return fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf8")).one : undefined;
  }
  leave(record: object) {
    fs.writeFileSync(this.file, JSON.stringify({ one: { folder: path.join(this.home, "my work"), at: Date.now(), ...record } }));
  }

  /** A session of Tron with this shell. */
  open(shell: string, kind: Kind) {
    const env: Record<string, string> = windows
      ? (process.env as Record<string, string>)
      : { HOME: this.home, PATH: ["/usr/bin", "/bin", path.dirname(shell)].join(":"), TERM: "xterm-256color", LANG: "en_US.UTF-8", BASH_SILENCE_DEPRECATION_WARNING: "1", POWERSHELL_TELEMETRY_OPTOUT: "1", POWERSHELL_UPDATECHECK: "Off" };
    const started = shellIntegration.integrate(shell, posix(kind) ? [] : ["-NoLogo"], env, path.join(this.home, "shell-init"));
    const here: { session?: Session } = {};
    const comebacks = new Comebacks(() => this.file, () => here.session);
    const { token, folder = this.home } = comebacks.begin("one", { kind });
    const term = startShell(pty, shell, started.args, { cols: 200, rows: 40, cwd: folder, env: started.env, token });
    const prompt = new ShellFolder(term.pid, async () => folder, { tells: true, startedIn: folder, powershell: !posix(kind) });
    const output = new SessionOutput(term, () => {});
    let said = "";
    const given = ANSWERS.map(() => 0);
    here.session = { shell: term, type: (data: string) => term.write(data), output, prompt };
    const sequences = new Sequences();
    term.onData((data) => {
      const complete = sequences.take(data);
      prompt.printed(complete);
      comebacks.hear("one", complete, output.says.hear(complete));
      output.push(data);
      // A question can come in two pieces, and a shell without its answer waits for ten seconds.
      said += data;
      for (const [i, [question, answer]] of ANSWERS.entries()) for (const times = said.split(question).length - 1; given[i] < times; given[i]++) if (i < 2 || !posix(kind)) term.write(answer);
    });
    this.term = term;
    this.comebacks = comebacks;
    return { comebacks, prompt, session: here.session, said: () => said };
  }

  async close() {
    await this.comebacks!.finish();
    this.comebacks!.stopped("one");
    this.term!.kill();
  }
}

const HARD = ["--open", "it's", "$(touch hacked)", "a; b", "*", "~", "!!", "`x`", "日本 語", "‘’", "a\\b", "-", "%PATH%", ...(windows ? [] : ['"', "", "\\"])];
const KINDS: Kind[] = windows ? ["pwsh", "powershell"] : ["zsh", "bash", "fish", "pwsh"];

for (const kind of KINDS) {
  const [shell] = shellsOf(kind);
  describe.skipIf(!shell)(kind, () => {
    it("starts a program with exactly the words it left, in its folder, once somebody looks", { timeout: 60_000 }, async () => {
      const place = new Place(kind);
      place.leave({ words: [process.execPath, place.program, ...HARD] });
      const { comebacks, prompt } = place.open(shell, kind);
      await expect.poll(() => prompt.atPrompt, { timeout: 30_000 }).toBe(true);
      expect(place.starts).toEqual([]);
      comebacks.seen("one");
      comebacks.seen("one");
      await expect.poll(() => place.starts, { timeout: 20_000 }).toEqual([{ args: HARD, cwd: path.join(place.home, "my work") }]);
      expect(fs.readdirSync(path.join(place.home, "my work"))).toEqual([]);
      await place.close();
    });

    it("knows whose conversation is whose when two agents begin at once", { timeout: 60_000 }, async () => {
      const before = process.env.CLAUDE_CONFIG_DIR;
      const agents = (process.env.CLAUDE_CONFIG_DIR = path.join(base, `agents of ${kind}`));
      fs.mkdirSync(agents);
      fs.writeFileSync(path.join(agents, "claude.cjs"), CLAUDE);
      const both = ["1", "2"].map((n) => {
        const place = new Place(`${kind} ${n}`);
        return { place, session: place.open(shell, kind).session!, id: `${n.repeat(8)}-2222-4333-8444-555555555555` };
      });
      await Promise.all(both.map(async ({ session, id }) => {
        expect(await typeAtPrompt(session, `${posix(kind) ? "" : "& "}"${process.execPath}" "${path.join(agents, "claude.cjs")}" ${id}`)).toBe(true);
      }));
      const lineOf = ({ place }: (typeof both)[number]) => (place.kept as { line?: string } | undefined)?.line;
      for (const { place, session, id } of both) {
        // Everything that leads there, to see where it stops.
        const seen = async () => ({ line: lineOf({ place, session, id }), running: session.output?.says.running?.command, programs: await programsOn(session.shell), notes: fs.existsSync(path.join(agents, "sessions")) && fs.readdirSync(path.join(agents, "sessions")) });
        await expect.poll(seen, { timeout: 20_000 }).toMatchObject({ line: expect.stringMatching(new RegExp(`claude\\.cjs" --resume ${id}$`)) });
      }
      for (const { place } of both) await place.close();
      for (const one of both) expect(lineOf(one)).toMatch(new RegExp(`--resume ${one.id}$`));
      if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = before;
    });
  });
}

describe.skipIf(!shellsOf("pwsh").length)("PowerShell that has just drawn its prompt", () => {
  const [shell] = shellsOf("pwsh");
  /** Each of them types the line into a new shell, so long after the prompt is there. */
  const each = async (name: string, delays: number[], send: (session: NonNullable<Session>, line: string) => unknown) => {
    const tries = delays.map((delay, n) => async () => {
      const place = new Place(`${name} ${n}`);
      const { prompt, session, said } = place.open(shell, "pwsh");
      await expect.poll(() => prompt.atPrompt, { timeout: 30_000, interval: 5 }).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, delay));
      await send(session!, `& '${process.execPath}' '${place.program}' '--open' 'it''s' '日本 語' '*'`);
      for (const until = Date.now() + 15_000; !place.starts.length && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 50));
      const { starts } = place;
      const screen = JSON.stringify(said().slice(-600));
      await place.close();
      return { delay, starts: starts.map(({ args }) => args), ...(starts.length !== 1 && { screen }) };
    });
    const found: Awaited<ReturnType<(typeof tries)[number]>>[] = [];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let next = tries.shift(); next; next = tries.shift()) found.push(await next());
    }));
    return found.sort((a, b) => a.delay - b.delay);
  };
  const DELAYS = [0, 0, 2, 5, 10, 15, 20, 30, 40, 60, 80, 100, 130, 160, 200, 250, 300, 400, 500, 700];

  it("runs what Tron types there, and once", { timeout: 200_000 }, async () => {
    for (const { delay, ...found } of await each("typed", DELAYS, typeAtPrompt)) expect(found, `${delay} ms`).toEqual({ starts: [["--open", "it's", "日本 語", "*"]] });
  });

  it("tells what becomes of a line that is typed without waiting", { timeout: 200_000 }, async () => {
    const found = await each("raw", DELAYS, (session, line) => session.type(`${line}\r`));
    for (const one of found.filter(({ screen }) => screen)) console.log("PROBE", JSON.stringify(one));
    console.log("PROBE", found.filter(({ starts }) => starts.length === 1).length, "of", found.length, "ran");
  });
});

describe.skipIf(windows)("what is noted", () => {
  const [shell] = shellsOf("zsh").concat(shellsOf("bash"));
  const kind = shellIntegration.shellKind(shell ?? "") as Kind;
  const quoted = (...words: string[]) => words.map((word) => shellIntegration.asWord(word, kind)).join(" ");
  /** What stays on the disk when this ran as Tron ended. */
  const after = async (name: string, ...args: string[]) => {
    const place = new Place(name);
    const { session } = place.open(shell, kind);
    await typeAtPrompt(session!, quoted(process.execPath, place.program, ...args));
    await expect.poll(() => place.starts.length, { timeout: 20_000 }).toBe(/--runs|--both/.test(args[0]) ? 2 : 1);
    await new Promise((done) => setTimeout(done, 500));
    await place.close();
    return place.kept;
  };

  it("is what the program says of itself, for somebody to decide", { timeout: 60_000 }, async () => {
    expect(await after("says", "--report", "nvim", "-S", "a b.vim")).toMatchObject({ words: ["nvim", "-S", "a b.vim"], asks: true });
    // Without a word of its own, only somebody knows whether it may run twice.
    for (const args of [["--report"], ["x"]]) expect(await after(args[0], ...args)).toMatchObject({ line: expect.stringMatching(new RegExp(`program\\.cjs'? ${args[0]}$`)), asks: true });
  });

  it("is what brings back the program that was started, and not one inside it", { timeout: 60_000 }, async () => {
    expect(await after("inside", "--runs", "--report", "inner", "x")).toMatchObject({ words: ["inner", "x"], asks: true });
    expect(await after("both", "--both", "--report", "inner", "x")).toMatchObject({ words: ["outer", "inner", "x"] });
    // Codex goes on by itself only where Codex was started.
    const goesOn = ["/tmp/codex", "resume", "11111111-2222-4333-8444-555555555555"];
    expect(await after("poses", "--report", ...goesOn)).toMatchObject({ words: goesOn, asks: true });
  });

  it("waits for somebody who has begun to type, and for a program that Tron cannot vouch for", { timeout: 60_000 }, async () => {
    const place = new Place("typed");
    place.leave({ words: ["nvim", "-S", "a b.vim"], name: "notes" });
    const { comebacks, prompt } = place.open(shell, kind);
    expect(comebacks.awaited("one")).toEqual({ name: "notes", line: undefined });
    // A terminal answers by itself when the shell asks what it is.
    for (const answer of ["\x1b[?62;22c", "\x1b[24;80R", "\x1b]11;rgb:0/0/0\x07", "\x1b[I"]) comebacks.typed("one", answer);
    expect(comebacks.awaited("one")?.line).toBeUndefined();
    comebacks.typed("one", "l");
    expect(comebacks.awaited("one")).toEqual({ name: "notes", line: "command nvim -S 'a b.vim'" });
    await expect.poll(() => prompt.atPrompt, { timeout: 20_000 }).toBe(true);
    comebacks.seen("one");
    await new Promise((done) => setTimeout(done, 800));
    expect(comebacks.awaited("one")?.line).toBeDefined();
    await place.close();
    expect(place.kept).toMatchObject({ words: ["nvim", "-S", "a b.vim"] });
  });

  /** A session without a shell, where commands say when they begin and end. */
  const told = (place: Place) => {
    const says = new ProgramSays();
    const session = { shell: { pid: -1 }, type() {}, output: { says }, prompt: { speaks: true, atPrompt: true, last: place.home } } as unknown as Session;
    const comebacks = new Comebacks(() => place.file, () => session);
    comebacks.begin("one", { kind });
    return { comebacks, hear: (text: string) => comebacks.hear("one", text, says.hear(text)) };
  };
  const begins = (command: string) => `\x1b]1337;TronBlockStart;1;1;${command}\x07`;
  const ends = (code: number) => `\x1b]1337;TronBlockEnd;1;1;${code};\x07\x1b]1337;TronPrompt\x07`;

  it("is settled by another command, even one that is over at once", async () => {
    const place = new Place("short");
    place.leave({ line: "claude --resume x" });
    const { comebacks, hear } = told(place);
    expect(comebacks.awaited("one")).not.toBeNull();
    hear(`${begins("ls")}a\r\n${ends(0)}`);
    expect(comebacks.awaited("one")).toBeNull();
    await comebacks.finish();
    expect(place.kept).toBeUndefined();
  });

  it("is a command that ended along with the computer, and not one that was done", async () => {
    for (const [code, line] of [[143, "sleep"], [0, undefined]] as const) {
      const place = new Place(`ended ${code}`);
      const { comebacks, hear } = told(place);
      hear(begins("sleep"));
      await expect.poll(() => place.kept, { timeout: 5_000 }).toMatchObject({ line: "sleep", asks: true });
      hear(ends(code));
      await comebacks.finish();
      expect((place.kept as { line?: string } | undefined)?.line).toBe(line);
    }
  });

  it("goes with its folder", async () => {
    const place = new Place("folder");
    place.leave({ words: ["nvim"], folder: path.join(place.home, "gone") });
    const comebacks = new Comebacks(() => place.file, () => undefined);
    expect(comebacks.begin("one", { kind })).toEqual({ token: expect.any(String), folder: undefined });
    expect(comebacks.awaited("one")).toBeNull();
    await comebacks.finish();
    expect(place.kept).toBeUndefined();
  });
});
