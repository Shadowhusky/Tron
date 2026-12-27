import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import type { Language } from "../../shared/transcript.cjs";
import { TheirThread } from "../features/agent/theirThread";
import { inShort, readThread, type ThreadItem } from "../features/agent/threadModel";

const load = createRequire(import.meta.url);
const transcript: typeof import("../../shared/transcript.cjs") = load("../../shared/transcript.cjs");
const claudeSays: Language = load("../../shared/claudeSays.cjs");
const codexSays: Language & { conversationAmong(reports: { pid: number; words: string[] }[]): Promise<{ id: string; file: string | null; home: string } | null> } = load("../../shared/codexSays.cjs");
const { readLine } = claudeSays;
const readBefore = (file: string, end: number) => transcript.readBefore({ file, language: claudeSays }, end);
const readAfter = (file: string, from: number) => transcript.readAfter({ file, language: claudeSays }, from);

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
const uses = (id: string, name: string, input: object) => claude({ type: "tool_use", id, name, input });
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
      uses("t1", "Read", { file_path: "/srv/cart.ts" }),
      uses("t2", "Bash", { command: "npm test", description: "Run the tests" }),
      got("t1", "export const total = 1"),
      got("t2", [{ type: "text", text: "2 failed" }], { is_error: true }),
      text("It was off by one.", true),
    ];
    expect(shown(new TheirThread(lines.flatMap((one) => readLine(one))).steps)).toEqual([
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
      JSON.stringify({ type: "last-prompt", lastPrompt: "" }),
      JSON.stringify({ type: "last-prompt", lastPrompt: "<task-notification>done</task-notification>" }),
      JSON.stringify({ type: "custom-title", customTitle: "x" }),
    ];
    expect(quiet.flatMap((one) => readLine(one))).toEqual([]);
    expect(readLine(user("<command-message>deploy</command-message><command-name>/deploy</command-name><command-args>the site</command-args>"))[0].asks?.text).toBe("/deploy the site");
    expect(readLine(user("<task-notification>done</task-notification>"))[0].note).toBe("wakes");
    expect(readLine(user([{ type: "text", text: "[Request interrupted by user]" }]))[0].note).toBe("stopped");
    expect(readLine(line("system", null, { subtype: "compact_boundary" }))[0].note).toBe("shortened");
  });

  it("keeps what somebody sent while it worked, ran themselves or did not allow, and why it stopped", () => {
    const lines = [
      user([{ type: "image" }, { type: "image" }]),
      uses("t1", "Bash", { command: "rm -rf build" }),
      line("attachment", null, { attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: [{ type: "text", text: "Not the build folder" }] } }),
      got("t1", "The user doesn't want to proceed with this tool use. The tool use was rejected", { is_error: true }),
      user("<bash-input>git status</bash-input><bash-stdout>nothing to commit</bash-stdout><bash-stderr></bash-stderr>"),
      user("<bash-input>ls</bash-input>"),
      user("<bash-stdout>cart.ts</bash-stdout><bash-stderr></bash-stderr>"),
      line("assistant", { model: "<synthetic>", content: [{ type: "text", text: "You've hit your session limit" }], stop_reason: "stop_sequence" }, { isApiErrorMessage: true }),
    ];
    const { steps } = new TheirThread(lines.flatMap((one) => readLine(one)));
    expect(steps.map(({ step, output }) => `${step}: ${output}`)).toEqual([
      "separator: 2 pictures", "failed: rm -rf build\n---\nUser denied", "steered: Not the build folder",
      "executed: git status\n---\nnothing to commit", "executed: ls\n---\ncart.ts", "error: You've hit your session limit",
    ]);
  });

  it("leaves out the places that pictures have in the text", () => {
    const asks = (text: string, pictures: number) => shown(new TheirThread(readLine(user([{ type: "text", text }, ...Array.from({ length: pictures }, () => ({ type: "image" }))]))).steps);
    expect(asks("[Image #1] This date is cut off", 1)).toEqual(["separator: This date is cut off"]);
    expect(asks("[Image #1]", 1)).toEqual(["separator: A picture"]);
    expect(asks("[Image #1] [Image #2]", 2)).toEqual(["separator: 2 pictures"]);
    expect(asks("What does [Image #1] mean in a log?", 0)).toEqual(["separator: What does [Image #1] mean in a log?"]);
  });

  it("shows a task that the clock began by its name, and nothing of what stands around pasted words", () => {
    const task = '<scheduled-task name="sort-the-mail" file="/srv/tasks/sort-the-mail.md">\nLook through the mail.\n</scheduled-task>';
    const { steps } = new TheirThread(readLine(user(task, { origin: { kind: "task-notification", subkind: "scheduled-trigger" } })));
    expect(shown(steps)).toEqual(["separator: Sort the mail", "system: Begun on schedule"]);
    expect(readLine(JSON.stringify({ type: "last-prompt", lastPrompt: `${task.slice(0, 60)}…` }))[0].was).toBe("Sort the mail");
    expect(readLine(user('<pasted_content id="3f0a">\nError: 404\n</pasted_content id="3f0a">\nWhy is that?'))[0].asks?.text).toBe("Error: 404\nWhy is that?");
  });

  it("goes on by itself when something has ended, and the last answer is the one that counts", () => {
    const lines = [user("Watch the build"), text("It runs.", true), user("<task-notification>ended</task-notification>"), uses("t1", "Bash", { command: "npm test" }), got("t1", "ok"), text("It has passed.", true)];
    const [{ items }, ...others] = readThread(new TheirThread(lines.flatMap((one) => readLine(one))).steps, { running: false, pending: null });
    expect(others).toEqual([]);
    expect(items.map(({ kind }) => kind)).toEqual(["answer", "note", "step", "answer"]);
    expect(inShort(items)).toMatchObject([{ kind: "answer", text: "It has passed." }]);
  });

  it("quotes what went wrong, for Tron's own advice is about its own models", () => {
    const failed = (words: string) => readThread(new TheirThread([user("Go on"), line("assistant", { content: [{ type: "text", text: words }] }, { isApiErrorMessage: true })].flatMap((one) => readLine(one))).steps, { running: false, pending: null })[0].items;
    expect(failed("OAuth token has expired (401) · Please run /login")).toMatchObject([{ kind: "ending", text: "OAuth token has expired (401) · Please run /login", detail: "" }]);
    expect(failed(`API Error: 500 ${"x".repeat(300)}`)).toMatchObject([{ text: `API Error: 500 ${"x".repeat(185)}…`, detail: `API Error: 500 ${"x".repeat(300)}` }]);
  });

  it("tells which limit was reached and when it is over, and how full its context is", () => {
    const usage = { input_tokens: 3, cache_creation_input_tokens: 1_000, cache_read_input_tokens: 40_000, output_tokens: 90 };
    const answer = line("assistant", { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "It was off by one." }], stop_reason: "end_turn", usage });
    expect(readLine(answer).map(({ says, ends, holds }) => ({ says, ends, holds }))).toEqual([
      { says: "It was off by one.", ends: true, holds: undefined },
      { says: undefined, ends: undefined, holds: { used: 41_003, model: "claude-opus-5-5" } },
    ]);
    const limit = (status: string) => line("assistant", { role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "You've hit your 5-hour limit · resets 3pm" }] },
      { isApiErrorMessage: true, error: "rate_limit", apiErrorStatus: 429, quotaLimits: { status, rateLimitType: "five_hour", resetsAt: 1_800_000_900 } });
    expect(readLine(limit("rejected"))).toMatchObject([{ fails: "You've hit your 5-hour limit · resets 3pm", limit: { kind: "five_hour", until: 1_800_000_900_000 } }]);
    expect(readLine(limit("allowed_warning"))[0]).not.toHaveProperty("limit");
    const thread = new TheirThread([user("Go"), answer].flatMap((one) => readLine(one)));
    expect(thread.holds).toEqual({ used: 41_003, model: "claude-opus-5-5" });
    thread.add(readLine(line("system", null, { subtype: "compact_boundary", compactMetadata: { trigger: "auto", preTokens: 41_003, postTokens: 6_000 } })));
    expect(thread.holds?.used).toBe(6_000);
    expect(shown(thread.steps)).toEqual(["separator: Go", "done: It was off by one.", "system: Shortened the earlier context"]);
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

describe("what was sent from here", () => {
  const LATE = "asks: Not picked up yet";
  const over = () => [user("Fix the total"), text("It was off by one.", true)].flatMap((one) => readLine(one));
  const added = (prompt: string) => line("attachment", null, { attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt } });
  const last = (thread: TheirThread, n = 2) => shown(thread.steps).slice(-n);
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("stands there at once, and keeps its place when the agent has written it down", () => {
    const thread = new TheirThread(over());
    expect(thread.sends("And now the  tax,\nplease")).toBe(true);
    expect(last(thread)).toEqual(["separator: And now the  tax,", "silent: Sending"]);
    const key = () => readThread(thread.steps, { running: true, pending: null }).at(-1)!.key;
    const before = key();
    thread.add(readLine(user("And now the tax, please")));
    expect(last(thread)).toEqual(["done: It was off by one.", "separator: And now the tax, please"]);
    expect(thread.isSending).toBe(false);
    expect(key()).toBe(before);
    // Also when earlier requests come in above it, which may have the same words.
    thread.sends("Fix the total");
    thread.addEarlier([user("Fix the total"), text("Done.", true)].flatMap((one) => readLine(one)));
    expect(thread.isSending).toBe(true);
    expect(key()).toBe(before);
  });

  it("waits while the agent works, and begins a turn when it has not been read before the end", () => {
    const thread = new TheirThread([user("Fix the total"), uses("t1", "Bash", { command: "npm test" })].flatMap((one) => readLine(one)));
    thread.sends("Only the cart");
    thread.sends("And then the tax");
    expect(last(thread)).toEqual(["steered: Only the cart", "steered: And then the tax"]);
    expect(readThread(thread.steps, { running: true, pending: null })[0].items.map((item) => (item as { state?: string }).state)).toEqual(["running", "running", "running"]);
    thread.add(readLine(added("Only the cart")));
    expect(last(thread, 3).map((one) => one.split(":")[0])).toEqual(["executing", "steered", "steered"]);
    expect(thread.steps.filter(({ payload }) => payload?.isWaiting)).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    thread.add([got("t1", "14 passed"), text("Done.", true)].flatMap((one) => readLine(one)));
    expect(last(thread)).toEqual(["separator: And then the tax", "silent: Sending"]);
    thread.add(readLine(user("And then the tax")));
    expect(last(thread)).toEqual(["done: Done.", "separator: And then the tax"]);
  });

  it("says so when nothing comes of it, until something else is taken or somebody has looked", () => {
    const thread = new TheirThread(over());
    thread.sends("This goes into a menu");
    vi.advanceTimersByTime(9_000);
    expect(shown(thread.look()).at(-1)).toBe("silent: Sending");
    vi.advanceTimersByTime(1_000);
    expect(shown(thread.look()).at(-1)).toBe(LATE);
    thread.sends("Once more");
    thread.add(readLine(user("Once more")));
    expect(last(thread)).toEqual(["done: It was off by one.", "separator: Once more"]);

    thread.add(readLine(text("Yes.", true)));
    thread.sends("This one too");
    vi.advanceTimersByTime(10_000);
    thread.forgetLate();
    expect(last(thread, 1)).toEqual(["done: Yes."]);
  });

  it("is not for commands of the agent itself, which writes down something else", () => {
    const thread = new TheirThread(over());
    for (const command of ["/compact", " /model opus", "!git status", "# Remember this", "$ship"]) expect(thread.sends(command)).toBe(false);
    expect(last(thread, 1)).toEqual(["done: It was off by one."]);
  });
});

describe("a request that goes on for longer than anybody has read", () => {
  const was = (lastPrompt: string) => JSON.stringify({ type: "last-prompt", lastPrompt, leafUuid: "x", sessionId: "s" });
  const todo = (...todos: string[]) => uses(`plan${++n}`, "TodoWrite", { todos: todos.map((content) => ({ content, status: "pending" })) });
  const step = (i: number) => [uses(`s${i}`, "Bash", { command: `step ${i}` }), got(`s${i}`, `result ${i}`)];
  const saying = (item: ThreadItem) => (item.kind === "step" ? item.name : item.kind === "plan" ? "the plan" : item.text);
  const read = (thread: TheirThread, added = 0) => readThread(thread.steps, { running: false, pending: null, added });
  const names = (thread: TheirThread, added = 0) =>
    new Map(read(thread, added).flatMap(({ key, prompt, items }) => [[`request ${prompt}`, key], ...items.map((item) => [saying(item), item.key])] as [string, string][]));

  it("says what was asked last, as far as Claude Code notes it, and never sends that again", () => {
    const thread = new TheirThread([...step(1), was("[Image #1] Make the tests pa…"), ...step(2), was("Make the tests pa…")].flatMap((one) => readLine(one)));
    expect(read(thread)).toMatchObject([{ prompt: "Make the tests pa…", isCut: true, steps: 2 }]);
    // What comes now has its own request.
    thread.add([was("And now this"), user("And now this"), text("Done.", true), was("And now this")].flatMap((one) => readLine(one)));
    expect(read(thread).map(({ prompt, isCut }) => [prompt, isCut])).toEqual([["Make the tests pa…", true], ["And now this", false]]);
    // The note is about the request that has been read, and nothing is known of the one before.
    const later = new TheirThread([...step(1), user("And now this"), was("And now this")].flatMap((one) => readLine(one)));
    expect(read(later).map(({ prompt }) => prompt)).toEqual(["", "And now this"]);
    // A command that somebody ran themselves needs none.
    expect(read(new TheirThread([user("<bash-input>ls</bash-input><bash-stdout>cart.ts</bash-stdout><bash-stderr></bash-stderr>"), was("x")].flatMap((one) => readLine(one))))).toMatchObject([{ prompt: "", isCut: false }]);
  });

  it("keeps its name and those of its rows when the rest of it comes in above", () => {
    const beginning = [user("Before that"), text("Yes.", true), user("Make the tests pass, all of them"), todo("One"), ...step(1), claude({ type: "thinking", thinking: "Hm." })];
    const middle = [text("Now the others."), todo("One", "Two"), ...step(2), uses("s3", "Bash", { command: "step 3" })];
    const end = [got("s3", "late"), was("Make the tests pa…"), ...step(4), todo("One", "Two", "Three"), ...step(5), text("All of them pass.", true), user("Thank you"), text("Gladly.", true)];
    const thread = new TheirThread(end.flatMap((one) => readLine(one)));
    const first = names(thread);
    expect([...first.keys()]).toEqual(["request Make the tests pa…", "step 4", "the plan", "step 5", "All of them pass.", "request Thank you", "Gladly."]);

    thread.addEarlier(middle.flatMap((one) => readLine(one)));
    const second = names(thread);
    expect(second.get("step 4")).toBe(first.get("step 4"));
    expect([...second.keys()].slice(0, 6)).toEqual(["request Make the tests pa…", "Now the others.", "the plan", "step 2", "step 3", "step 4"]);

    thread.addEarlier(beginning.flatMap((one) => readLine(one)));
    const all = names(thread, 1);
    expect(read(thread).map(({ prompt, isCut }) => [prompt, isCut])).toEqual([["Before that", false], ["Make the tests pass, all of them", false], ["Thank you", false]]);
    for (const known of [first, second]) for (const [what, name] of known) if (!what.startsWith("request")) expect([what, all.get(what)]).toEqual([what, name]);
    expect(all.get("request Make the tests pass, all of them")).toBe(first.get("request Make the tests pa…"));
    expect(new Set(all.values()).size).toBe(all.size);
  });
});

describe("a large file", () => {
  const size = (at: string) => fs.statSync(at).size;
  const asked = (said: { asks?: { text: string } }[]) => said.flatMap(({ asks }) => asks?.text ?? []);

  it("is read from its end, some requests at a time, and followed", async () => {
    const filler = "x".repeat(3_000);
    const at = file("large.jsonl", Array.from({ length: 400 }, (_, i) => [user(`Request ${i}`), uses(`a${i}`, "Bash", { command: `echo ${i}` }), got(`a${i}`, filler), text(`Answer ${i}`, true)]).flat());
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

  it("is not read further than fills some screens when one request goes on for hours", async () => {
    const steps = Array.from({ length: 3_000 }, (_, i) => [uses(`l${i}`, "Bash", { command: `echo ${i}` }), got(`l${i}`, "x".repeat(1_500))]);
    const at = file("long.jsonl", [user("Go on"), ...steps.flat()]);
    const { from, said } = await readBefore(at, size(at));
    expect(said.length).toBeGreaterThanOrEqual(300);
    expect(said.length).toBeLessThan(1_000);
    expect(from).toBeGreaterThan(0);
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

  it("tells what was said last without being read any further", async () => {
    const last = (...lines: string[]) => transcript.readLast({ file: file("last.jsonl", lines), language: claudeSays });
    const work = Array.from({ length: 40 }, (_, i) => [uses(`t${i}`, "Bash", { command: "npm test" }), got(`t${i}`, "x".repeat(20_000))]).flat();
    expect(await last()).toEqual({ text: "" });
    expect(await last(user("<command-name>/clear</command-name>", { rowSource: "local" }))).toEqual({ text: "" });
    expect(await last(user("Fix the total"), text("## Done\n\nThe **discount** was in\n- `src/cart.ts`", true))).toEqual({ text: "Done The discount was in src/cart.ts", isOver: true });
    expect(await last(user("Fix the total"), text("I look at the cart first."), ...work)).toEqual({ text: "I look at the cart first." });
    expect(await last(text("Done.", true), user("And the\nrounding?"), ...work)).toEqual({ text: "And the rounding?", isAsked: true });
    expect(await last(user("Fix it"), line("assistant", { content: [{ type: "text", text: "You've hit your limit · resets 3pm" }] }, { isApiErrorMessage: true }))).toEqual({ text: "You've hit your limit · resets 3pm" });
    expect((await last(text("word ".repeat(100), true)))!.text).toMatch(/^(word ){47}word…$/);
    const whole = "## Done\n\nThe **discount** was in\n- `src/cart.ts`";
    expect(await transcript.readLast({ file: file("whole.jsonl", [text(whole, true)]), language: claudeSays }, true)).toEqual({ text: "Done The discount was in src/cart.ts", whole, isOver: true });
    expect(await last(text("Long ago."), ...Array.from({ length: 500 }, (_, i) => got(`t${i}`, "x".repeat(20_000))))).toBeNull();
  });

  it("can be empty", async () => {
    const at = file("empty.jsonl", []);
    expect(await readBefore(at, 0)).toEqual({ from: 0, to: 0, said: [] });
  });
});

describe("a picture", () => {
  const block = (data: string, media_type = "image/png") => ({ type: "image", source: { type: "base64", media_type, data } });

  it("is one of its line, wherever that has it", () => {
    const seen = line("user", { role: "user", content: [
      { type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: "Two views" }, block("one"), block("two", "image/jpeg")] },
      { type: "tool_result", tool_use_id: "b", content: "nothing" },
      { type: "tool_result", tool_use_id: "c", content: [block("three")] },
    ] });
    expect(claudeSays.picturesIn(seen)).toEqual([{ mediaType: "image/png", base64: "one" }, { mediaType: "image/jpeg", base64: "two" }, { mediaType: "image/png", base64: "three" }]);
    expect(readLine(seen)[0].got).toEqual([{ id: "a", text: "Two views", pictures: [{}, {}] }, { id: "b", text: "nothing" }, { id: "c", text: "", pictures: [{}] }]);
    expect(claudeSays.picturesIn(user([{ type: "text", text: "This one" }, block("mine"), { type: "image", source: { type: "url", url: "https://a.b/c.png" } }]))).toEqual([{ mediaType: "image/png", base64: "mine" }, null]);
    const { steps } = new TheirThread([{ ...readLine(uses("a", "Read", { file_path: "/srv/my page.png" }))[0] }, { ...readLine(got("a", ""))[0], got: [{ id: "a", text: "", pictures: [{ width: 40, height: 25 }] }], place: 90 }], "k");
    expect(steps.at(-1)!.payload.images).toEqual([{ base64: "", mediaType: "", name: "my page.png", at: "said/k/90/0", width: 40, height: 25 }]);
  });

  /** 40 by 25 pixels in one colour. Of a JPEG only the beginning. */
  it.each([
    ["png", "iVBORw0KGgoAAAANSUhEUgAAACgAAAAZCAIAAADMuvsyAAAAPUlEQVR4nO3NMQEAIBADsVIhaEIO8lmpgfulMZC179EEj6xqDDKZ/RpjzFWpMcZclRpjzFWpMcZclRqL8gDPpwEY1+D6MAAAAABJRU5ErkJggg=="],
    ["jpeg", "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDACgcHiMeGSgjISMtKygwPGRBPDc3PHtYXUlkkYCZlo+AjIqgtObDoKrarYqMyP/L2u71////m8H////6/+b9//j/2wBDASstLTw1PHZBQXb4pYyl+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj/wAARCAAZACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCvRRRSOcKKKKACiiigAooooAKKKKACiiigD//Z"],
    ["progressive", "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDACgcHiMeGSgjISMtKygwPGRBPDc3PHtYXUlkkYCZlo+AjIqgtObDoKrarYqMyP/L2u71////m8H////6/+b9//j/2wBDASstLTw1PHZBQXb4pYyl+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj/wgARCAAZACgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAWAQEBAQAAAAAAAAAAAAAAAAAAAQP/2gAMAwEAAhADEAAAAZiZgAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAED/2gAIAQEAAQUCJ//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQMBAT8BX//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQIBAT8BX//EABQQAQAAAAAAAAAAAAAAAAAAAED/2gAIAQEABj8CJ//EABQQAQAAAAAAAAAAAAAAAAAAAED/2gAIAQEAAT8hJ//aAAwDAQACAAMAAAAQCCCCCC//xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAEDAQE/EF//xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAECAQE/EF//xAAUEAEAAAAAAAAAAAAAAAAAAABA/9oACAEBAAE/ECf/2Q=="],
    ["gif", "R0lGODdhKAAZAIEAAB54UAAAAAAAAAAAACwAAAAAKAAZAEAINQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJUmFAADs="],
    ["webp", "UklGRj4AAABXRUJQVlA4IDIAAAAwAwCdASooABkAPzmaxVuvKyekJWgB4CcJZwDQkBBF2G4AAP7fcGHyzOFefAMQ1CAAAA=="],
    ["lossless", "UklGRh4AAABXRUJQVlA4TBEAAAAvJwAGAAdQvHoUqv+BiOh/AAA="],
    ["alpha", "UklGRm4AAABXRUJQVlA4WAoAAAAQAAAAJwAAGAAAQUxQSBYAAAABDzD/ERFCadsGzP9Hd+PyiP6nBp0KVlA4IDIAAAAwAwCdASooABkAPzmaxVuvKyekJWgB4CcJZwDQkBBF2G4AAP7fcGHyzOFefAMQ1CAAAA=="],
  ])("says how large it is before it is there: %s", (_kind, data) => {
    expect(readLine(user([block(data)]))[0].asks!.pictures).toEqual([{ width: 40, height: 25 }]);
  });

  it("stays in the file until somebody looks at it, and is found again by its place", async () => {
    const PNG = Buffer.from("\x89PNG\r\n\x1a\n and more", "latin1");
    fs.mkdirSync(path.join(folder, "my shots"), { recursive: true });
    fs.writeFileSync(path.join(folder, "my shots", "page.png"), PNG);
    fs.writeFileSync(path.join(folder, "my shots", "notes.png"), "no picture");
    const shot = (name: string) => pathToFileURL(path.join(folder, "my shots", name)).href;
    const done = (item: object, i: number) => JSON.stringify({ timestamp: "2026-12-25T05:51:46.000Z", ordinal: i, type: "event_msg", payload: { type: "item_completed", turn_id: "t", item: { id: `i${i}`, ...item } } });
    const id = "019b0000-0000-7000-8000-000000000002";
    const day = new Date(0x019b00000000);
    const at = path.join(folder, "sessions", String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
    fs.mkdirSync(at, { recursive: true });
    const address = (data: string) => `data:image/jpeg;base64,${data}`;
    fs.writeFileSync(path.join(at, `rollout-x-${id}.jsonl`), [
      { type: "UserMessage", content: [{ type: "text", text: "Which one?" }, { type: "image", image_url: address("first") }, { type: "image", image_url: address("s".repeat(700_000)) }] },
      { type: "ImageView", path: shot("page.png") },
      { type: "ImageView", path: shot("notes.png") },
      { type: "McpToolCall", server: "browser", tool: "shoot", result: { content: [{ type: "image", mimeType: "image/webp", data: "web" }] } },
    ].map(done).join("\n") + "\n");
    const before = process.env.CODEX_HOME;
    process.env.CODEX_HOME = folder;
    try {
      const transcripts = new transcript.Transcripts(() => ({ pid: process.pid, reports: [{ pid: process.pid, words: ["codex", "resume", id] }] }));
      const { said, key } = (await transcripts.said("s"))!;
      const { steps } = new TheirThread(said, key);
      expect(shown(steps).slice(0, 2)).toEqual(["separator: Which one?", `executed: Read file: ${path.join(folder, "my shots", "page.png")}`]);
      const images: { name: string; at: string }[] = steps.flatMap(({ payload }) => payload?.images ?? []);
      expect(images.map(({ name }) => name)).toEqual(["Picture", "Picture", "page.png", "notes.png", "Picture"]);
      expect(await Promise.all(images.map(({ at }) => transcripts.picture("s", at)))).toEqual([
        { mediaType: "image/jpeg", base64: "first" }, { mediaType: "image/jpeg", base64: "s".repeat(700_000) },
        { mediaType: "image/png", base64: PNG.toString("base64") }, null, { mediaType: "image/webp", base64: "web" },
      ]);
      expect(await transcripts.picture("another", images[0].at)).toBeNull();
      for (const wrong of ["", "said/x/0/0", `said/${id}/-1/0`, `said/${id}/0/9`, `said/${id}/../0`]) expect([wrong, await transcripts.picture("s", wrong)]).toEqual([wrong, null]);
    } finally {
      if (before === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = before;
    }
  });
});

describe("an agent that comes back when somebody looks", () => {
  const ids = { claude: "11111111-2222-4333-8444-555555555555", codex: "019b0000-0000-7000-8000-000000000003" };
  const session = (asleep?: object) => new transcript.Transcripts(() => ({ pid: process.pid, asleep }) as never).last("s", true);

  it("has left where its last words stand", async () => {
    const home = fs.mkdtempSync(path.join(folder, "asleep-"));
    const day = new Date(0x019b00000000);
    const days = path.join(home, "sessions", String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
    for (const at of [path.join(home, "projects", "-work-shop"), days]) fs.mkdirSync(at, { recursive: true });
    const claude = [text("I look at the cart first."), text("Done **now**.", true)];
    const codex = [{ type: "UserMessage", content: [{ type: "text", text: "Fix it" }] }, { type: "AgentMessage", content: [{ type: "Text", text: "Not yet." }], phase: "commentary" }];
    fs.writeFileSync(path.join(home, "projects", "-work-shop", `${ids.claude}.jsonl`), `${claude.join("\n")}\n`);
    fs.writeFileSync(path.join(days, `rollout-x-${ids.codex}.jsonl`), codex.map((item, i) => `${JSON.stringify({ timestamp: "2026-12-25T05:51:46.000Z", ordinal: i, type: "event_msg", payload: { type: "item_completed", turn_id: "t", item: { id: `i${i}`, ...item } } })}\n`).join(""));
    const before = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
    Object.assign(process.env, { CLAUDE_CONFIG_DIR: home, CODEX_HOME: home });
    try {
      for (const folder of ["/work/shop", "/moved/since", undefined]) {
        expect(await session({ line: `claude --model opus --resume ${ids.claude}`, folder })).toEqual({ text: "Done now.", whole: "Done **now**.", isOver: true });
      }
      expect(await session({ words: ["/opt/bin/codex", "resume", ids.codex] })).toEqual({ text: "Not yet.", whole: "Not yet." });
      for (const other of [undefined, { line: "npm run dev" }, { line: "claude" }, { line: `claude --resume ${ids.codex}` }, { words: ["vim", "resume", ids.codex] }]) expect(await session(other)).toBeNull();
    } finally {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});

describe("what stands in the file of Codex", () => {
  let ordinal = 0;
  const event = (payload: object) => JSON.stringify({ timestamp: new Date(1_800_000_000_000 + ordinal * 1000).toISOString(), ordinal: ordinal++, type: "event_msg", payload });
  const item = (item: object, turn = "turn-1") => event({ type: "item_completed", thread_id: "t", turn_id: turn, item: { id: `item-${ordinal}`, ...item }, started_at_ms: 1_800_000_000_000, completed_at_ms: 1_800_000_012_000 });
  const asks = (text: string, turn?: string) => item({ type: "UserMessage", content: [{ type: "text", text }] }, turn);
  const says = (text: string, phase = "commentary") => item({ type: "AgentMessage", content: [{ type: "Text", text }], phase });
  const runs = (script: string, more = {}) => item({ type: "CommandExecution", command: ["/bin/zsh", "-lc", script], parsed_cmd: [{ type: "unknown", cmd: script }], status: "completed", aggregated_output: "", exit_code: 0, ...more });
  const thread = (...lines: string[]) => new TheirThread(lines.flatMap((one) => codexSays.readLine(one)));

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

  it("names the files when a command only reads some", () => {
    const reads = (...paths: string[]) => item({ type: "CommandExecution", command: ["/bin/zsh", "-lc", "x"], parsed_cmd: paths.map((path) => ({ type: "read", cmd: `cat ${path}`, name: path, path })), status: "completed", aggregated_output: "", exit_code: 0 });
    expect(shown(thread(asks("Go"), reads("src/cart.ts", "src/index.ts", "src/cart.ts")).steps)[1]).toBe("executed: Read file: src/cart.ts, src/index.ts");
  });

  it("tells what was sent in between from a request, also when the beginning of the turn has not been read", () => {
    expect(shown(thread(runs("npm test"), asks("Leave the discount as it is")).steps)).toEqual(["separator: ", "executed: npm test", "steered: Leave the discount as it is"]);
    // The context can be shortened first in a turn.
    expect(shown(thread(asks("One", "a"), item({ type: "ContextCompaction" }, "b"), asks("Two", "b")).steps)).toEqual(["separator: One", "system: Shortened the earlier context", "separator: Two"]);
  });

  it("knows a stop, a failure, and requests that were taken back", () => {
    expect(shown(thread(asks("Go"), event({ type: "turn_aborted", turn_id: "turn-1", reason: "interrupted" })).steps)).toEqual(["separator: Go", "stopped: Stopped"]);
    expect(shown(thread(asks("Go"), event({ type: "task_complete", turn_id: "turn-1", last_agent_message: null, error: { message: "You've hit your usage limit." } })).steps)).toEqual(["separator: Go", "error: You've hit your usage limit."]);
    const back = thread(asks("One", "a"), asks("Two", "b"), asks("Three", "c"), event({ type: "thread_rolled_back", num_turns: 2 }), asks("Another two", "d"));
    expect(shown(back.steps)).toEqual(["separator: One", "separator: Another two"]);
  });

  it("tells how much of its context and of the plan is used, and that a limit was reached", () => {
    const counted = (used: number, more = {}) => event({ type: "token_count", info: { last_token_usage: { total_tokens: 96_000 }, model_context_window: 258_400 }, rate_limits: { primary: { used_percent: used, window_minutes: 300, resets_at: 1_800_000_900 }, secondary: { used_percent: 41, window_minutes: 10_080, resets_at: 1_800_400_000 }, ...more } });
    const { holds, steps } = thread(asks("Go"), counted(12), says("I look."), counted(34));
    expect(holds).toEqual({ used: 96_000, of: 258_400, limits: [{ minutes: 300, used: 34, until: 1_800_000_900_000 }, { minutes: 10_080, used: 41, until: 1_800_400_000_000 }] });
    expect(shown(steps)).toEqual(["separator: Go", "message: I look."]);

    const { limitIn } = load("../../shared/goesOn.cjs") as { limitIn(said: object[]): object | null };
    const over = (info: unknown) => event({ type: "task_complete", turn_id: "turn-1", last_agent_message: null, error: { message: "You've hit your usage limit.", codex_error_info: info } });
    const said = (...lines: string[]) => lines.flatMap((one) => codexSays.readLine(one));
    expect(limitIn(said(asks("Go"), counted(100), over("usage_limit_exceeded")))).toEqual({ kind: "five_hour", until: 1_800_000_900_000, isPlain: true });
    expect(limitIn(said(asks("Go"), counted(34, { secondary: { used_percent: 100, window_minutes: 10_080, resets_at: 1_800_400_000 } }), over("usage_limit_exceeded")))).toEqual({ kind: "seven_day", until: 1_800_400_000_000, isPlain: true });
    // Nobody knows when that is over, and another error is no limit.
    expect(limitIn(said(asks("Go"), over("usage_limit_exceeded")))).toBeNull();
    expect(limitIn(said(asks("Go"), counted(100), over("other")))).toBeNull();
    expect(limitIn(said(asks("Go"), counted(100), says("Done.", "final_answer"), event({ type: "task_complete", last_agent_message: "Done." })))).toBeNull();
  });

  it("was written in another way before 0.160", () => {
    const { steps } = thread(
      event({ type: "user_message", message: "<environment_context>\n</environment_context>" }), event({ type: "user_message", message: "Fix the total", images: [], local_images: ["/tmp/a.png"] }),
      event({ type: "agent_message", message: "I look first." }), event({ type: "agent_message", message: "It was off by one." }), event({ type: "task_complete", last_agent_message: "It was off by one." }),
    );
    expect(shown(steps)).toEqual(["separator: Fix the total", "message: I look first.", "done: It was off by one."]);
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
      expect(await codexSays.conversationAmong([{ pid: 1, words: ["/usr/local/bin/codex", "resume", id, "--no-daemon"] }, { pid: 2, words: ["vim", "notes.md"] }])).toEqual({ id, file: path.join(at, `rollout-2027-01-03T23-59-00-${id}.jsonl`), home: folder });
      expect(await codexSays.conversationAmong([{ pid: 2, words: ["vim", "notes.md"] }])).toBeNull();
    } finally {
      if (before === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = before;
    }
  });
});
