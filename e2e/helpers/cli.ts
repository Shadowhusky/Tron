import fs from "node:fs";
import path from "node:path";
import { onWindows } from "./shell";

/**
 * Speaks as much of both protocols as a turn needs, and does what stands behind DO: in the request.
 * Started without arguments in a terminal, it looks like Claude Code there and keeps what it is sent in `<name>-typed.log`.
 */
const FAKE = `const fs = require("node:fs");
const { execSync } = require("node:child_process");
const [name, ...args] = process.argv.slice(2);
const claude = name === "claude";
// A title, a piece of advice or a question: the real programs cannot change files then.
const asking = args.some((arg) => arg.includes("read-only")) || args.includes("--tools") || args[args.indexOf("--permission-mode") + 1] === "plan";
const say = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
if (args[0] === "--version") { console.log(claude ? "2.1.294 (Claude Code)" : "codex-cli 0.140.0"); process.exit(0); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
if (args[0] === "login") { console.log("Logged in using ChatGPT"); process.exit(0); }
if (args[0] === "debug") {
  console.log(JSON.stringify({ models: [{ slug: "gpt-9-hidden", visibility: "hide" }, { slug: "gpt-9-sol", display_name: "GPT-9-Sol", visibility: "list" }] }));
  process.exit(0);
}
if (!args.length && process.stdin.isTTY) {
  const log = require("node:path").join(__dirname, name + "-typed.log");
  process.stdout.write("\\x1b]0;✳ Claude Code\\x07\\x1b[?2004h✻ Welcome to Claude Code!\\r\\n\\r\\n> ");
  process.stdin.setRawMode(true);
  process.stdin.on("data", (part) => {
    if (part.includes(3)) process.exit(0);
    fs.appendFileSync(log, part);
  });
  return;
}

function work(text) {
  const steps = JSON.parse((/DO:(\\[.*\\])/.exec(text) || [, "[]"])[1]);
  steps.forEach(({ write, content, run }, i) => {
    const id = "step-" + i;
    if (claude) say({ type: "assistant", message: { content: [{ type: "tool_use", id, name: run ? "Bash" : "Write", input: run ? { command: run } : { file_path: write, content } }] } });
    else say({ type: "item.started", item: run ? { id, type: "command_execution", command: run } : { id, type: "file_change", changes: [{ path: write, kind: "update" }] } });
    if (run) execSync(run); else fs.writeFileSync(write, content);
    if (claude) say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "" }] } });
    else say({ type: "item.completed", item: run ? { id, type: "command_execution", command: run, exit_code: 0, aggregated_output: "" } : { id, type: "file_change", changes: [{ path: write, kind: "update" }], status: "completed" } });
  });
}

/** The real ones think before they act, and Tron takes a first look at the folder meanwhile. */
const think = (then) => setTimeout(then, 600);
let input = "";
process.stdin.on("data", (part) => {
  input += part;
  if (!claude) return;
  for (let end = input.indexOf("\\n"); end >= 0; end = input.indexOf("\\n")) {
    const message = JSON.parse(input.slice(0, end) || "{}");
    input = input.slice(end + 1);
    if (message.type === "control_request") say({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { models: [{ value: "default", displayName: "Default (recommended)" }, { value: "opus", displayName: "Opus 9" }] } } });
    if (message.type !== "user") continue;
    say({ type: "system", subtype: "init", session_id: "11111111-1111-4111-8111-111111111111", model: "fake" });
    think(() => {
      if (!asking) work(message.message.content.map((part) => part.text || "").join("\\n"));
      say({ type: "result", subtype: "success", is_error: false, result: "That is done.", session_id: "11111111-1111-4111-8111-111111111111" });
    });
  }
});
process.stdin.on("end", () => {
  if (claude) return process.exit(0);
  say({ type: "thread.started", thread_id: "22222222-2222-4222-8222-222222222222" });
  think(() => {
    if (!asking) work(input);
    say({ type: "item.completed", item: { id: "said", type: "agent_message", text: "That is done." } });
    say({ type: "turn.completed", usage: {} });
  });
});
`;

/**
 * Puts a `claude` and a `codex` that cost nothing first in the path of this home. Gives the variables that the app needs for
 * it, and the line that starts one in a terminal.
 */
export function installClis(home: string) {
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "fake.cjs"), FAKE);
  for (const name of ["claude", "codex"]) {
    // Like npm installs them.
    if (onWindows) fs.writeFileSync(path.join(bin, `${name}.cmd`), `@"${process.execPath}" "${bin}\\fake.cjs" ${name} %*\r\n`);
    else fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${bin}/fake.cjs" ${name} "$@"\n`, { mode: 0o755 });
  }
  fs.appendFileSync(path.join(home, ".zshrc"), `\nexport PATH="${bin}:$PATH"\n`);
  return {
    env: (onWindows ? { PATH: `${bin};${process.env.PATH}` } : {}) as Record<string, string>,
    start: (name: "claude" | "codex") => (onWindows ? `& "${path.join(bin, name)}.cmd"` : `"${path.join(bin, name)}"`),
  };
}
