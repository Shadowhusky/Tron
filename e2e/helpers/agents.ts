import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { onWindows } from "./shell";

const SHARED = String.raw`const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
fs.appendFileSync(path.join(os.homedir(), "starts.log"), JSON.stringify({ name: path.parse(__filename).name, args, cwd: process.cwd() }) + "\n");
const say = (text) => process.stdout.write(text.replaceAll("\n", "\r\n"));
/** The files that a test wants from this agent for any request, in the folder where it runs. */
function writeFiles() {
  const list = path.join(os.homedir(), "writes.json");
  const files = fs.existsSync(list) ? (JSON.parse(fs.readFileSync(list, "utf8"))[path.parse(__filename).name] ?? {}) : {};
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.resolve(name)), { recursive: true });
    fs.writeFileSync(path.resolve(name), text);
  }
}
const LINE = "────────────────────────────────";
const box = () => say("\n" + LINE + "\n❯ \n" + LINE + "\n  ? for shortcuts\x1b[2A\r❯ ");
/** Gets the next keys instead of the line, for a question with answers to choose from. */
let choosing = null;
/** Hands over every line that is typed, and ends with ^C. Esc stops what is done now. */
function listen(enter, end, stop = () => {}) {
  let typed = "";
  /** Several lines at once are one request, and only their number is shown. */
  let pasted = null;
  /** What comes while one still starts can be lost. */
  const deaf = path.join(os.homedir(), "deaf");
  const hearsFrom = Date.now() + (fs.existsSync(deaf) ? Number(fs.readFileSync(deaf, "utf8")) : 0);
  process.on("SIGHUP", () => end(false)).on("SIGTERM", () => end(false));
  process.stdin.setRawMode(true).on("data", (data) => {
    if (Date.now() < hearsFrom) return;
    for (const [key] of String(data).matchAll(/\x1b\[[AB]|\x1b\[20[01]~|[^]/g)) {
      if (key === "\x03") return end(true);
      if (key === "\x1b[200~") {
        pasted = "";
        continue;
      }
      if (key === "\x1b[201~") {
        const more = (pasted ?? "").split("\r").length - 1;
        typed += (pasted ?? "").replaceAll("\r", "\n");
        say(more ? "[Pasted text #1 +" + more + " lines]" : (pasted ?? ""));
        pasted = null;
        continue;
      }
      if (pasted !== null) {
        pasted += key;
        continue;
      }
      if (key === "\x1b") {
        stop();
        continue;
      }
      if (choosing) {
        choosing(key);
        continue;
      }
      if (key === "\r") say("\x1b[2B\n"), enter(typed.trim()), (typed = "");
      else (typed += key), say(key);
    }
  });
}
const answer = (text) => "I looked into this: " + text + "\nThe page now keeps the session cookie for a week.\nThe middleware renews the token early.\nAll eleven tests of the module pass on this machine.";
`;

/**
 * Claude Code as far as a terminal is concerned: what it leaves in its folder while it runs, its title, a conversation
 * that is on the disk after the first message, and `/clear`, which begins another one. It answers at once, or in the
 * steps that a test has written down for a request with `Agents.turns`.
 */
const CLAUDE = String.raw`${SHARED}
const home = path.join(os.homedir(), ".claude");
const project = path.join(home, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const own = path.join(home, "sessions", process.pid + ".json");
const at = args.indexOf("--resume");
let id = at < 0 ? randomUUID() : args[at + 1];
const kept = () => path.join(project, id + ".jsonl");
if (at >= 0 && !fs.existsSync(kept())) {
  console.error("No conversation found with session ID: " + id);
  process.exit(1);
}
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.dirname(own), { recursive: true });
const startedAt = Date.now();
const note = () => fs.writeFileSync(own, JSON.stringify({ pid: process.pid, sessionId: id, cwd: process.cwd(), startedAt, kind: "interactive", entrypoint: "cli" }));
const lines = () => (fs.existsSync(kept()) ? fs.readFileSync(kept(), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
let last = lines().at(-1)?.uuid ?? null;
/** One line of its file, with what the real one writes as far as somebody reads it. */
function keep(type, more) {
  const uuid = randomUUID();
  fs.appendFileSync(kept(), JSON.stringify({ parentUuid: last, isSidechain: false, type, ...more, uuid, timestamp: new Date().toISOString(), sessionId: id, cwd: process.cwd(), entrypoint: "cli" }) + "\n");
  last = uuid;
}
const asked = (content, more) => {
  keep("user", { message: { role: "user", content }, ...more });
  if (typeof content === "string") fs.appendFileSync(path.join(home, "history.jsonl"), JSON.stringify({ display: content, pastedContents: {}, timestamp: Date.now(), project: process.cwd(), sessionId: id }) + "\n");
};
const answered = (block, stop_reason = "tool_use", holds = 0) => {
  const usage = holds && { model: "claude-opus-5-5", usage: { input_tokens: 4, cache_creation_input_tokens: 196, cache_read_input_tokens: holds - 200, output_tokens: 90 } };
  keep("assistant", { message: { role: "assistant", content: [block], stop_reason, ...usage } });
};
/** What somebody has asked, alone or with a picture. Results and stops come from the person as well. */
const words = (content) => (typeof content === "string" ? content : content.some(({ type }) => type === "image") && content.find(({ type }) => type === "text")?.text);
const messages = () => {
  const all = [];
  for (const { type, message } of lines()) {
    if (type === "user" && words(message.content)) all.push({ text: words(message.content) });
    if (type === "assistant" && message.stop_reason === "end_turn") all.at(-1).said = message.content[0].text;
  }
  return all;
};
const title = (sign = "✳") => say("\x1b]0;" + sign + " " + (messages()[0]?.text ?? "Claude Code") + "\x07");
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const script = path.join(os.homedir(), "turns.json");

/** Notes each size that its terminal has. The real one draws everything again then, and this one its question. */
let again = () => title();
const sized = () => (fs.appendFileSync(path.join(os.homedir(), "sizes.log"), process.stdout.columns + "x" + process.stdout.rows + "\n"), again());
process.stdout.on("resize", sized);

/** Asks for a yes with the arrow keys, and draws its question again at every key. */
async function choose(rows, answers) {
  let mark = 0;
  const draw = () => say("\n" + [...rows, ...answers.map((text, i) => (i === mark ? " ❯ " : "   ") + (i + 1) + ". " + text), "", " Esc to cancel"].join("\n") + "\n");
  draw();
  again = () => (say("\x1b[2J\x1b[H"), draw());
  await new Promise((done) => {
    choosing = (key) => {
      if (key === "\r") return done();
      mark = Math.min(answers.length - 1, Math.max(0, mark + (key === "\x1b[B" ? 1 : key === "\x1b[A" ? -1 : 0)));
      say("\x1b[2J\x1b[H");
      draw();
    };
  });
  choosing = null;
  again = () => title();
  say("\x1b[2J\x1b[H");
  return mark;
}

/**
 * The plan has reached a limit. The real one can offer what to do then, and takes nothing else until that is closed. Or it
 * goes on by itself after a while, unless somebody presses Escape. True when somebody has.
 */
let close = null;
async function reached({ kind, until, hasMenu, isItself }) {
  const text = kind === "seven_day" ? "You've hit your weekly limit · resets Monday at 9am" : "You've hit your 5-hour limit · resets 3pm";
  keep("assistant", { isApiErrorMessage: true, error: "rate_limit", apiErrorStatus: 429, message: { role: "assistant", model: "<synthetic>", content: [{ type: "text", text }] }, quotaLimits: { status: "rejected", rateLimitType: kind, resetsAt: until / 1000 } });
  say("  ⎿ " + text + "\n");
  if (isItself) {
    title();
    say("\nUsage limit reached · limit resets 3pm\nContinuing automatically at 3pm · esc to cancel\n");
    const isOff = await new Promise((done) => {
      close = () => done(true);
      setTimeout(done, until + 1000 - Date.now(), false);
    });
    close = null;
    say("\x1b[2J\x1b[H" + (isOff ? "Automatic continue cancelled" : "Usage limit reset · Continuing automatically") + "\n");
    return isOff;
  }
  if (!hasMenu) return;
  say("\n What do you want to do?\n\n ❯ 1. Stop and wait for limit to reset\n   2. Upgrade your plan\n\n Esc to cancel\n");
  await new Promise((done) => {
    close = done;
    choosing = (key) => key === "\r" && done();
  });
  choosing = close = null;
  say("\x1b[2J\x1b[H❯ Build it\n  ⎿ " + text + "\n");
}

/** The turn that goes on. Another one, or null, ends it. */
let busy = null;
/** Step by step what a test has written down: words, tools with their results, questions, and pauses in between. */
async function work(steps) {
  const mine = (busy = {});
  let turns = 0;
  const turn = () => busy === mine && !choosing && !close && title("◐◓◑◒"[turns++ % 4]);
  turn();
  // As long as it works the real one turns its sign, and one that stands still counts as stopped.
  const sign = setInterval(turn, 1000);
  try {
    await take(steps, mine);
  } finally {
    clearInterval(sign);
  }
}
async function take(steps, mine) {
  for (const { after = 0, says, uses, got = "", failed, takes = 200, asks, ends, limit, holds } of steps) {
    await pause(after);
    if (busy !== mine) return;
    if (says || ends) {
      answered({ type: "text", text: says ?? ends }, ends && "end_turn", holds);
      say("⏺ " + (says ?? ends) + "\n");
    }
    if (limit && (await reached(limit))) break;
    if (!uses) continue;
    const [name, input] = uses;
    const tool = "toolu_" + randomUUID();
    answered({ type: "tool_use", id: tool, name, input });
    say("⏺ " + name + "(" + (input.command ?? input.file_path ?? "") + ")\n");
    const refused = asks && (await choose([LINE, " Bash command", "", "   " + input.command, "", " Do you want to proceed?"], ["Yes", "No"]));
    if (!asks) await pause(takes);
    if (busy !== mine) return;
    asked([{ type: "tool_result", tool_use_id: tool, content: refused ? "The user doesn't want to proceed with this tool use. The tool use was rejected." : got, ...((refused || failed) && { is_error: true }) }]);
  }
  busy = null;
  title();
  box();
}
function interrupt() {
  if (close) return close();
  if (!busy) return;
  busy = null;
  asked([{ type: "text", text: "[Request interrupted by user]" }]);
  say("  ⎿ Interrupted");
  title();
  box();
}
note();
sized();
const begin = () => {
  say("✻ Claude Code v2.1.354\n");
  for (const { text, said } of messages()) say("❯ " + text + (said ? "\n⏺ " + said : "") + "\n");
  title();
  box();
};
const first = path.join(os.homedir(), "asks-first");
if (fs.existsSync(first)) void choose([LINE, " Accessing workspace:", "", " " + process.cwd(), "", " Is this a project you created or one you trust?"], ["Yes, I trust this folder", "No, exit"]).then((no) => (no ? process.exit(1) : (fs.rmSync(first), begin())));
else begin();
listen(
  (text) => {
    if (text === "/exit") return process.kill(process.pid, "SIGTERM");
    // What the real one does with its tool for commands: no terminal, only what they print and their code.
    if (text.startsWith("!")) {
      return void require("node:child_process").exec(text.slice(1), (error, out, err) => {
        fs.appendFileSync(path.join(os.homedir(), "used.log"), JSON.stringify({ command: text.slice(1), out: out.trim(), err: err.trim(), code: error?.code ?? 0 }) + "\n");
        say("⏺ " + (out + err).trimEnd());
        box();
      });
    }
    if (busy) return keep("attachment", { attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: text } });
    if (text === "/clear") {
      id = randomUUID();
      last = null;
      note();
      say("\x1b[2J\x1b[HA new conversation");
    } else {
      asked(text);
      writeFiles();
      const steps = fs.existsSync(script) && JSON.parse(fs.readFileSync(script, "utf8"))[text];
      if (steps) return void work(steps);
      const said = answer(text);
      answered({ type: "text", text: said }, "end_turn");
      say("⏺ " + said);
    }
    title();
    box();
  },
  (byHand) => {
    const end = () => {
      say("\nResume this session with: claude --resume " + id);
      fs.rmSync(own, { force: true });
      fs.appendFileSync(path.join(os.homedir(), "ends.log"), id + "\n");
      process.exit(0);
    };
    if (byHand) end();
    else setTimeout(end, 200);
  },
  interrupt,
);
`;

/** Programs that tell the terminal how they come back, with OSC 7577. Their reports are signed with the terminal's token. */
const REPORTS = String.raw`${SHARED}
const token = process.env.OSC7577_TOKEN;
delete process.env.OSC7577_TOKEN;
const base64 = (text) => Buffer.from(text).toString("base64");
function report(pairs) {
  if (!token) return;
  const body = "pid=" + process.pid + ":time=" + Math.floor(Date.now() / 1000) + ":" + pairs;
  process.stdout.write("\x1b]7577;" + body + ":mac=" + createHash("sha256").update(body + ":" + token).digest("hex") + "\x1b\\");
}
const comesBackWith = (...words) => report("argv=" + words.map(base64).join(",") + ":cwd=" + base64(process.cwd()));
const own = path.join(__dirname, path.parse(__filename).name + (process.platform === "win32" ? ".cmd" : ""));
`;

/** Codex, which says so once its conversation is kept. The id of that begins with the moment when it began. */
const CODEX = String.raw`${REPORTS}
const now = new Date();
const id = args[0] === "resume" ? args[1] : now.getTime().toString(16).padStart(12, "0").replace(/^(.{8})/, "$1-") + randomUUID().slice(13).replace(/^-./, "-7");
const two = (number) => String(number).padStart(2, "0");
const day = path.join(os.homedir(), ".codex", "sessions", String(now.getFullYear()), two(now.getMonth() + 1), two(now.getDate()));
let ordinal = 0;
function write(payload) {
  fs.mkdirSync(day, { recursive: true });
  const line = { timestamp: new Date().toISOString(), ordinal: ordinal++, type: "event_msg", payload };
  fs.appendFileSync(path.join(day, "rollout-" + now.toISOString().slice(0, 19).replaceAll(":", "-") + "-" + id + ".jsonl"), JSON.stringify(line) + "\n");
}
function keep(item, turn) {
  const at = Date.now();
  write({ type: "item_completed", thread_id: id, turn_id: turn, item: { id: "item-" + (ordinal + 1), ...item }, started_at_ms: at - 1500, completed_at_ms: at });
}
/** How much of its context and of the plan is used. */
const count = () => {
  const resets = (hours) => Math.floor(Date.now() / 1000) + hours * 3600;
  write({ type: "token_count", info: { last_token_usage: { total_tokens: 96000 }, model_context_window: 258400 }, rate_limits: { primary: { used_percent: 34, window_minutes: 300, resets_at: resets(2) }, secondary: { used_percent: 41, window_minutes: 10080, resets_at: resets(70) } } });
};
const title = () => say("\x1b]0;⠿ Codex\x07");
say("OpenAI Codex (v0.180.0)\n" + (args[0] === "resume" ? "Going on with " + id : "A new conversation"));
title();
box();
if (args[0] === "resume") comesBackWith(own, "resume", id);
listen(
  (text) => {
    if (text === "/quit") return report("clear=1"), process.exit(0);
    const turn = randomUUID();
    writeFiles();
    keep({ type: "UserMessage", content: [{ type: "text", text }] }, turn);
    keep({ type: "CommandExecution", command: ["/bin/zsh", "-lc", "ls"], parsed_cmd: [{ type: "unknown", cmd: "ls" }], status: "completed", aggregated_output: "src", exit_code: 0 }, turn);
    keep({ type: "AgentMessage", content: [{ type: "Text", text: answer(text) }], phase: "final_answer" }, turn);
    count();
    say("• " + answer(text));
    comesBackWith(own, "resume", id);
    title();
    box();
  },
  (byHand) => {
    if (byHand) report("clear=1");
    process.exit(0);
  },
);
`;

/** A program that Tron has never heard of. It comes back with the words that follow `--as`. */
const EDITOR = String.raw`${REPORTS}
say("EDITOR open: " + JSON.stringify(args));
comesBackWith(own, ...JSON.parse(fs.readFileSync(path.join(os.homedir(), "words.json"), "utf8")));
listen(() => {}, () => process.exit(0));
`;

/** Puts a program with this name and code into a folder that belongs on the PATH. */
export function install(bin: string, name: string, code: string) {
  fs.mkdirSync(bin, { recursive: true });
  const file = path.join(bin, `${name}.cjs`);
  fs.writeFileSync(file, code);
  if (onWindows) fs.writeFileSync(path.join(bin, `${name}.cmd`), `@"${process.execPath}" "${file}" %*\r\n`);
  else fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${file}" "$@"\n`, { mode: 0o755 });
}

/** A pause, and then words, a tool with its result, or the end. With `asks` it waits for a yes. */
export interface Turn {
  after?: number;
  says?: string;
  uses?: [name: string, input: object];
  got?: string | object[];
  failed?: boolean;
  takes?: number;
  asks?: boolean;
  ends?: string;
  /** So many tokens stand in its context then. */
  holds?: number;
  /** The plan has reached a limit, which is over at this moment. */
  limit?: { kind: string; until: number; hasMenu?: boolean; isItself?: boolean };
}

const wordsOf = (asked: string | object[]) => (typeof asked === "string" ? asked : (asked as { text?: string }[]).map(({ text = "" }) => text).join(""));

/** A home with agents in it, for a Tron under test. */
export class Agents {
  readonly home: string;
  readonly bin: string;

  constructor(home: string) {
    this.home = home;
    this.bin = path.join(home, "bin");
    for (const [name, code] of Object.entries({ claude: CLAUDE, codex: CODEX, editor: EDITOR })) install(this.bin, name, code);
    // A login shell on a Mac puts other folders first, and the real agents of whoever runs the tests may be there.
    for (const file of [".zshrc", ".bashrc", ".bash_profile"]) fs.writeFileSync(path.join(home, file), `PATH="$HOME/bin:$PATH"\n`);
  }

  /** A conversation that Claude Code has kept in this folder: requests with their answers, or with all that was done. Go on with it with `--resume`. */
  keeps(cwd: string, said: [asked: string | object[], answered: string | Turn[]][]) {
    const id = randomUUID();
    const folder = path.join(this.home, ".claude", "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    let last: string | null = null;
    let at = Date.now() - said.length * 60_000;
    const line = (type: string, content: unknown, stop_reason?: string) => {
      const uuid = randomUUID();
      const written = JSON.stringify({ parentUuid: last, isSidechain: false, type, message: { role: type, content, stop_reason }, uuid, timestamp: new Date((at += 20_000)).toISOString(), sessionId: id, cwd, entrypoint: "cli" });
      last = uuid;
      return written;
    };
    /** The real one writes down again and again what it was asked last, but not all of it. */
    const note = (asked: string) => JSON.stringify({ type: "last-prompt", lastPrompt: asked.length > 200 ? `${asked.slice(0, 200)}…` : asked, leafUuid: last, sessionId: id });
    const step = ({ says, uses, got = "", failed, ends }: Turn) => {
      if (!uses) return [line("assistant", [{ type: "text", text: says ?? ends }], ends && "end_turn")];
      const tool = `toolu_${randomUUID()}`;
      return [
        line("assistant", [{ type: "tool_use", id: tool, name: uses[0], input: uses[1] }], "tool_use"),
        line("user", [{ type: "tool_result", tool_use_id: tool, content: got, ...(failed && { is_error: true }) }]),
      ];
    };
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${id}.jsonl`), said.flatMap(([asked, did]) => [
      line("user", asked),
      ...(typeof did === "string" ? [{ ends: did }] : did).flatMap((one, i) => [...step(one), ...(i % 20 ? [] : [note(wordsOf(asked))])]),
    ]).join("\n") + "\n");
    // It also keeps a list of all requests.
    fs.appendFileSync(path.join(this.home, ".claude", "history.jsonl"), said.map(([asked]) => `${JSON.stringify({ display: wordsOf(asked), pastedContents: {}, timestamp: at, project: cwd, sessionId: id })}\n`).join(""));
    return id;
  }

  /** Gives Claude Code a skill, of its own or of a project. */
  knows(name: string, about: string, hint?: string, folder = this.home) {
    const at = path.join(folder, ".claude", "skills", name);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "SKILL.md"), `---\nname: ${name}\ndescription: ${about}\n${hint ? `argument-hint: "${hint}"\n` : ""}---\n\n# ${name}\n`);
  }

  /** What somebody has asked Claude Code, in every conversation. */
  asked(): string[] {
    const file = path.join(this.home, ".claude", "history.jsonl");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line).display) : [];
  }

  /** What Claude Code does for a request that says exactly this. */
  turns(steps: Record<string, Turn[]>) {
    fs.writeFileSync(path.join(this.home, "turns.json"), JSON.stringify(steps));
  }

  /** The files that each of them writes for any request, below the folder where it runs. */
  writes(files: Partial<Record<"claude" | "codex", Record<string, string>>>) {
    fs.writeFileSync(path.join(this.home, "writes.json"), JSON.stringify(files));
  }

  /** Claude Code wants to know whether its folder can be trusted before it does anything else. */
  asksFirst() {
    fs.writeFileSync(path.join(this.home, "asks-first"), "");
  }

  /** For so long after their start they hear nothing. */
  deafFor(ms: number) {
    fs.writeFileSync(path.join(this.home, "deaf"), String(ms));
  }

  /** What makes the shells find them. */
  get env() {
    const name = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    return { [name]: `${this.bin}${path.delimiter}${process.platform === "darwin" ? "/usr/bin:/bin:/usr/sbin:/sbin" : process.env[name]}` };
  }

  /** What Claude Code got back from the commands that it has run itself: a line beginning with "!". */
  get used(): { command: string; out: string; err: string; code: number }[] {
    const log = path.join(this.home, "used.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : [];
  }

  /** The sizes that the terminal of Claude Code has had, one after the other. */
  get sizes() {
    return fs.readFileSync(path.join(this.home, "sizes.log"), "utf8").trim().split("\n");
  }

  /** Claude Code has put its things away so many times. */
  get ends() {
    const log = path.join(this.home, "ends.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").length : 0;
  }

  /** How they were started, one after the other. */
  get starts(): { name: string; args: string[]; cwd: string }[] {
    const log = path.join(this.home, "starts.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : [];
  }
}
