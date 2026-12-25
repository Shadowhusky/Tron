import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import type { Language } from "../../shared/transcript.cjs";
import { TheirThread } from "../features/agent/theirThread";

const load = createRequire(import.meta.url);
const transcript: typeof import("../../shared/transcript.cjs") = load("../../shared/transcript.cjs");
const claudeSays: Language = load("../../shared/claudeSays.cjs");
const codexSays: Language & { conversationAmong(reports: { pid: number; words: string[] }[]): Promise<{ id: string; file: string | null } | null> } = load("../../shared/codexSays.cjs");
const { readLine } = claudeSays;
const readBefore = (file: string, end: number) => transcript.readBefore(file, end, claudeSays);
const readAfter = (file: string, from: number) => transcript.readAfter(file, from, claudeSays);

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tron-transcript-"));
afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

let n = 0;
let last: string | null = null;
/** A line as Claude Code writes it. */
const line = (type: string, message: object | null, more: object = {}) => {
  const uuid = `u${++n}`;
  const entry = { parentUuid: last, isSidechain: false, ...(message && { message }), type, uuid, timestamp: new Date(1_800_000_000_000 + n * 1000).toISOString(), ...more };
  if (!(more as { isSidechain?: boolean }).isSidechain) last = uuid;
  return JSON.stringify(entry);
};
const user = (content: unknown, more?: object) => line("user", { role: "user", content }, more);
const claude = (block: object, stop_reason = "tool_use") => line("assistant", { role: "assistant", content: [block], stop_reason });
const text = (words: string, ends = false) => claude({ type: "text", text: words }, ends ? "end_turn" : "tool_use");
const use = (id: string, name: string, input: object) => claude({ type: "tool_use", id, name, input });
const got = (id: string, content: unknown, more = {}) => user([{ type: "tool_result", tool_use_id: id, content, ...more }]);
const file = (name: string, lines: string[]) => {
  const at = path.join(folder, name);
  fs.writeFileSync(at, lines.map((one) => `${one}\n`).join(""));
  return at;
};
const shown = (steps: { step: string; output: string }[]) => steps.map(({ step, output }) => `${step}: ${output.split("\n")[0]}`);

describe("what stands in the file of Claude Code", () => {
  it("becomes a conversation: what was asked, done and answered", () => {
    const lines = [
      user("Fix the total in the cart"),
      claude({ type: "thinking", thinking: "" }),
      text("I look at the cart first."),
      use("t1", "Read", { file_path: "/srv/cart.ts" }),
      use("t2", "Bash", { command: "npm test", description: "Run the tests" }),
      got("t1", "export const total = 1"),
      got("t2", [{ type: "text", text: "2 failed" }], { is_error: true }),
      text("It was off by one.", true),
    ];
    expect(shown(new TheirThread(lines.flatMap(readLine)).steps)).toEqual([
      "separator: Fix the total in the cart", "message: I look at the cart first.", "executed: Read file: /srv/cart.ts", "failed: npm test", "done: It was off by one.",
    ]);
  });

  it("leaves out what is only for Claude Code, and what sub-agents say", () => {
    const quiet = [
      user("Caveat: the messages below", { isMeta: true }),
      user("<command-name>/model</command-name><command-args></command-args>", { rowSource: "local" }),
      user("<local-command-stdout>Set model to opus</local-command-stdout>"),
      line("assistant", { content: [{ type: "text", text: "from a sub-agent" }] }, { isSidechain: true }),
      line("attachment", null, { attachment: {} }),
      line("attachment", null, { attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification>done</task-notification>" } }),
      user("This session is being continued from a previous conversation", { isCompactSummary: true }),
      line("assistant", { model: "<synthetic>", content: [{ type: "text", text: "No response requested." }], stop_reason: "stop_sequence" }),
      JSON.stringify({ type: "last-prompt", lastPrompt: "x" }),
    ];
    expect(quiet.flatMap(readLine)).toEqual([]);
    expect(readLine(user("<command-message>deploy</command-message><command-name>/deploy</command-name><command-args>the site</command-args>"))[0].asks?.text).toBe("/deploy the site");
    expect(readLine(user("<task-notification>done</task-notification>"))[0].note).toBe("wakes");
    expect(readLine(user([{ type: "text", text: "[Request interrupted by user]" }]))[0].note).toBe("stopped");
    expect(readLine(line("system", null, { subtype: "compact_boundary" }))[0].note).toBe("shortened");
  });

  it("keeps what somebody sent while it worked, ran themselves or did not allow, and why it stopped", () => {
    const lines = [
      user([{ type: "image" }, { type: "image" }]),
      use("t1", "Bash", { command: "rm -rf build" }),
      line("attachment", null, { attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: [{ type: "text", text: "Not the build folder" }] } }),
      got("t1", "The user doesn't want to proceed with this tool use. The tool use was rejected", { is_error: true }),
      user("<bash-input>git status</bash-input><bash-stdout>nothing to commit</bash-stdout><bash-stderr></bash-stderr>"),
      user("<bash-input>ls</bash-input>"),
      user("<bash-stdout>cart.ts</bash-stdout><bash-stderr></bash-stderr>"),
      line("assistant", { model: "<synthetic>", content: [{ type: "text", text: "You've hit your session limit" }], stop_reason: "stop_sequence" }, { isApiErrorMessage: true }),
    ];
    const { steps } = new TheirThread(lines.flatMap(readLine));
    expect(steps.map(({ step, output }) => `${step}: ${output}`)).toEqual([
      "separator: 2 pictures", "failed: rm -rf build\n---\nUser denied", "steered: Not the build folder",
      "executed: git status\n---\nnothing to commit", "executed: ls\n---\ncart.ts", "error: You've hit your session limit",
    ]);
  });

  it("says that pictures went along, without the places that they have in the text", () => {
    const asks = (text: string, pictures: number) => shown(new TheirThread(readLine(user([{ type: "text", text }, ...Array.from({ length: pictures }, () => ({ type: "image" }))]))).steps);
    expect(asks("[Image #1] This date is cut off", 1)).toEqual(["separator: This date is cut off", "system: With a picture"]);
    expect(asks("[Image #1] [Image #2]", 2)).toEqual(["separator: 2 pictures"]);
    expect(asks("What does [Image #1] mean in a log?", 0)).toEqual(["separator: What does [Image #1] mean in a log?"]);
  });

  it("goes back where somebody went back", () => {
    const thread = new TheirThread();
    const add = (one: string) => thread.add(readLine(one));
    add(user("Rename the button"));
    add(text("Done.", true));
    const before = last;
    add(user("Now delete it"));
    add(text("Deleted.", true));
    last = before;
    add(user("Now move it"));
    expect(shown(thread.steps)).toEqual(["separator: Rename the button", "done: Done.", "separator: Now move it"]);
  });
});

describe("a large file", () => {
  const size = (at: string) => fs.statSync(at).size;
  const asked = (said: { asks?: { text: string } }[]) => said.flatMap(({ asks }) => asks?.text ?? []);

  it("is read from its end, some requests at a time, and followed", async () => {
    const filler = "x".repeat(3_000);
    const at = file("large.jsonl", Array.from({ length: 400 }, (_, i) => [user(`Request ${i}`), use(`a${i}`, "Bash", { command: `echo ${i}` }), got(`a${i}`, filler), text(`Answer ${i}`, true)]).flat());
    const { from, to, said } = await readBefore(at, size(at));
    expect(to).toBe(size(at));
    expect(asked(said).at(-1)).toBe("Request 399");
    expect(asked(said).length).toBeLessThan(200);
    const before = await readBefore(at, from);
    expect(before.to).toBe(from);
    expect(asked(before.said).at(-1)).toBe(`Request ${399 - asked(said).length}`);
    expect(await readAfter(at, to)).toEqual({ to, said: [] });

    // A line that is still being written is not read yet.
    const next = user("Request 400");
    fs.appendFileSync(at, next.slice(0, 40));
    expect(await readAfter(at, to)).toEqual({ to, said: [] });
    fs.appendFileSync(at, `${next.slice(40)}\n`);
    const added = await readAfter(at, to);
    expect(asked(added.said)).toEqual(["Request 400"]);
    expect(added.to).toBe(size(at));
  });

  it("can be read to its beginning, with nothing lost or twice", async () => {
    const at = file("all.jsonl", Array.from({ length: 900 }, (_, i) => user(`Request ${i} ${"y".repeat(900)}`)));
    let { from, said } = await readBefore(at, size(at));
    while (from) {
      const before = await readBefore(at, from);
      said = [...before.said, ...said];
      from = before.from;
    }
    expect(asked(said).map((one) => Number(one.split(" ")[1]))).toEqual(Array.from({ length: 900 }, (_, i) => i));
  });

  it("may hold a line of many megabytes, before and after what is new", async () => {
    const picture = user([{ type: "image", source: { data: "p".repeat(20 * 1024 * 1024) } }]);
    const at = file("picture.jsonl", [user("First"), picture]);
    const first = await readBefore(at, size(at));
    expect(first).toMatchObject({ to: size(at), said: [] });
    expect(first.from).toBeLessThan(size(at));
    expect(asked((await readBefore(at, first.from)).said)).toEqual(["First"]);
    fs.appendFileSync(at, `${user("Last")}\n`);
    let { to, said } = await readAfter(at, first.from);
    while (to < size(at)) {
      const next = await readAfter(at, to);
      ({ to } = next);
      said = [...said, ...next.said];
    }
    expect(asked(said)).toEqual(["Last"]);
  });

  it("is read as far as it can be, also where a line is broken or has another form", async () => {
    const at = file("broken.jsonl", [user("First"), '{"parentUuid":null,"type":"user","uuid":"x","mess', line("assistant", { content: "not a list" }), user("Last")]);
    expect(asked((await readBefore(at, size(at))).said)).toEqual(["First", "Last"]);
  });

  it("can be empty", async () => {
    const at = file("empty.jsonl", []);
    expect(await readBefore(at, 0)).toEqual({ from: 0, to: 0, said: [] });
  });
});

describe("what stands in the file of Codex", () => {
  let ordinal = 0;
  const event = (payload: object) => JSON.stringify({ timestamp: new Date(1_800_000_000_000 + ordinal * 1000).toISOString(), ordinal: ordinal++, type: "event_msg", payload });
  const item = (item: object, turn = "turn-1") => event({ type: "item_completed", thread_id: "t", turn_id: turn, item: { id: `item-${ordinal}`, ...item }, started_at_ms: 1_800_000_000_000, completed_at_ms: 1_800_000_012_000 });
  const asks = (text: string, turn?: string) => item({ type: "UserMessage", content: [{ type: "text", text }] }, turn);
  const says = (text: string, phase = "commentary") => item({ type: "AgentMessage", content: [{ type: "Text", text }], phase });
  const runs = (script: string, more = {}) => item({ type: "CommandExecution", command: ["/bin/zsh", "-lc", script], parsed_cmd: [{ type: "unknown", cmd: script }], status: "completed", aggregated_output: "", exit_code: 0, ...more });
  const thread = (...lines: string[]) => new TheirThread(lines.flatMap(codexSays.readLine));

  it("becomes the same kind of conversation", () => {
    const { steps } = thread(
      asks("Fix the total in the cart"),
      item({ type: "Reasoning", summary_text: ["**Looking at the cart**"], raw_content: [] }),
      says("I look at the cart first."),
      item({ type: "CommandExecution", command: ["/bin/zsh", "-lc", "sed -n 1,80p src/cart.ts"], parsed_cmd: [{ type: "read", cmd: "sed -n 1,80p src/cart.ts", name: "cart.ts", path: "src/cart.ts" }], status: "completed", aggregated_output: "export const total = 1", exit_code: 0 }),
      runs("npm test", { status: "failed", aggregated_output: "2 failed", exit_code: 1 }),
      asks("Leave the discount as it is"),
      item({ type: "FileChange", status: "completed", changes: { "src/cart.ts": { type: "update", unified_diff: "@@ -1 +1 @@\n-export const total = 1\n+export const total = 2\n", move_path: null }, "src/new.ts": { type: "add", content: "export {}\n" } } }),
      item({ type: "McpToolCall", server: "docs", tool: "search", arguments: { query: "round" }, status: "completed", result: { content: [{ type: "text", text: "3 pages" }] } }),
      runs("git push", { status: "declined" }),
      says("It was off by one.", "final_answer"),
      event({ type: "task_complete", turn_id: "turn-1", last_agent_message: "It was off by one." }),
    );
    expect(steps.map(({ step, output }) => `${step}: ${output}`)).toEqual([
      "separator: Fix the total in the cart", "thought: **Looking at the cart**", "message: I look at the cart first.",
      "executed: Read file: src/cart.ts\n---\nexport const total = 1", "failed: npm test\n---\nExit code 1\n2 failed", "steered: Leave the discount as it is",
      "executed: Edited file: src/cart.ts", "executed: Wrote file: src/new.ts", 'executed: mcp__docs__search {"query":"round"}\n---\n3 pages', "failed: git push\n---\nUser denied", "done: It was off by one.",
    ]);
    expect(steps[6].payload).toMatchObject({ search: "export const total = 1", replace: "export const total = 2", startedAt: 1_800_000_000_000, finishedAt: 1_800_000_012_000 });
  });

  it("knows a stop, a failure, and requests that were taken back", () => {
    expect(shown(thread(asks("Go"), event({ type: "turn_aborted", turn_id: "turn-1", reason: "interrupted" })).steps)).toEqual(["separator: Go", "stopped: Stopped"]);
    expect(shown(thread(asks("Go"), event({ type: "task_complete", turn_id: "turn-1", last_agent_message: null, error: { message: "You've hit your usage limit." } })).steps)).toEqual(["separator: Go", "error: You've hit your usage limit."]);
    const back = thread(asks("One", "a"), asks("Two", "b"), asks("Three", "c"), event({ type: "thread_rolled_back", num_turns: 2 }), asks("Another two", "d"));
    expect(shown(back.steps)).toEqual(["separator: One", "separator: Another two"]);
  });

  it("was written in another way before 0.160", () => {
    const { steps } = thread(
      event({ type: "user_message", message: "<environment_context>\n</environment_context>" }), event({ type: "user_message", message: "Fix the total", images: [], local_images: ["/tmp/a.png"] }),
      event({ type: "agent_message", message: "I look first." }), event({ type: "agent_message", message: "It was off by one." }), event({ type: "task_complete", last_agent_message: "It was off by one." }),
    );
    expect(shown(steps)).toEqual(["separator: Fix the total", "system: With a picture", "message: I look first.", "done: It was off by one."]);
  });

  it("leaves out what is only for Codex", () => {
    expect(codexSays.readLine(asks("<environment_context>\n  <cwd>/srv</cwd>\n</environment_context>"))).toEqual([]);
    expect(codexSays.readLine(event({ type: "token_count", info: {} }))).toEqual([]);
    expect(codexSays.isOfUse('{"timestamp":"2026-12-25T05:51:46.000Z","ordinal":3,"type":"response_item","payload":{')).toBe(false);
    expect(codexSays.isOfUse('{"timestamp":"2026-12-25T05:51:46.000Z","ordinal":3,"type":"event_msg","payload":{')).toBe(true);
  });

  it("is found by the id that Codex tells the terminal", async () => {
    const began = new Date(2027, 0, 3, 23, 59);
    const id = `${began.getTime().toString(16).padStart(12, "0").replace(/^(.{8})/, "$1-")}-7000-8000-000000000001`;
    const at = path.join(folder, "sessions", "2027", "01", "03");
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, `rollout-2027-01-03T23-59-00-${id}.jsonl`), "");
    const before = process.env.CODEX_HOME;
    process.env.CODEX_HOME = folder;
    try {
      expect(await codexSays.conversationAmong([{ pid: 1, words: ["/usr/local/bin/codex", "resume", id, "--no-daemon"] }, { pid: 2, words: ["vim", "notes.md"] }])).toEqual({ id, file: path.join(at, `rollout-2027-01-03T23-59-00-${id}.jsonl`) });
      expect(await codexSays.conversationAmong([{ pid: 2, words: ["vim", "notes.md"] }])).toBeNull();
    } finally {
      if (before === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = before;
    }
  });
});
