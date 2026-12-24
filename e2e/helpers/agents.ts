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
const LINE = "────────────────────────────────";
const box = () => say("\n" + LINE + "\n❯ \n" + LINE + "\n  ? for shortcuts\x1b[2A\r❯ ");
/** Hands over every line that is typed, and ends with ^C. */
function listen(enter, end) {
  let typed = "";
  process.on("SIGHUP", () => end(false)).on("SIGTERM", () => end(false));
  process.stdin.setRawMode(true).on("data", (data) => {
    for (const key of String(data)) {
      if (key === "\x03") return end(true);
      if (key === "\r") say("\x1b[2B\n"), enter(typed.trim()), (typed = "");
      else (typed += key), say(key);
    }
  });
}
const answer = (text) => "I looked into this: " + text + "\nThe page now keeps the session cookie for a week.\nThe middleware renews the token early.\nAll eleven tests of the module pass on this machine.";
`;

/**
 * Claude Code as far as a terminal is concerned: what it leaves in its folder while it runs, its title, a conversation
 * that is on the disk after the first message, and `/clear`, which begins another one.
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
const messages = () => (fs.existsSync(kept()) ? fs.readFileSync(kept(), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
const title = () => say("\x1b]0;✳ " + (messages()[0]?.text ?? "Claude Code") + "\x07");
note();
say("✻ Claude Code v2.1.354\n");
for (const { text, said } of messages()) say("❯ " + text + "\n⏺ " + said + "\n");
title();
box();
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
    if (text === "/clear") {
      id = randomUUID();
      note();
      say("\x1b[2J\x1b[HA new conversation");
    } else {
      const said = answer(text);
      fs.appendFileSync(kept(), JSON.stringify({ text, said }) + "\n");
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

/** Codex, which says so once its conversation is kept. */
const CODEX = String.raw`${REPORTS}
const id = args[0] === "resume" ? args[1] : randomUUID();
const title = () => say("\x1b]0;⠿ Codex\x07");
say("OpenAI Codex (v0.180.0)\n" + (args[0] === "resume" ? "Going on with " + id : "A new conversation"));
title();
box();
if (args[0] === "resume") comesBackWith(own, "resume", id);
listen(
  (text) => {
    if (text === "/quit") return report("clear=1"), process.exit(0);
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
function install(bin: string, name: string, code: string) {
  fs.mkdirSync(bin, { recursive: true });
  const file = path.join(bin, `${name}.cjs`);
  fs.writeFileSync(file, code);
  if (onWindows) fs.writeFileSync(path.join(bin, `${name}.cmd`), `@"${process.execPath}" "${file}" %*\r\n`);
  else fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${file}" "$@"\n`, { mode: 0o755 });
}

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

  /** What makes the shells find them. */
  get env() {
    const name = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    return { [name]: `${this.bin}${path.delimiter}${process.platform === "darwin" ? "/usr/bin:/bin:/usr/sbin:/sbin" : process.env[name]}` };
  }

  /** What Claude Code got back from the commands that it has run itself: a line beginning with "!". */
  get used(): { command: string; out: string; err: string; code: number }[] {
    const log = path.join(this.home, "used.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  }

  /** Claude Code has put its things away so many times. */
  get ends() {
    const log = path.join(this.home, "ends.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").length : 0;
  }

  /** How they were started, one after the other. */
  get starts(): { name: string; args: string[]; cwd: string }[] {
    const log = path.join(this.home, "starts.log");
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  }
}
