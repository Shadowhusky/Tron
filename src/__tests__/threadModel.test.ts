import { describe, expect, it } from "vitest";
import { countSections, readThread, type Now, type Section, type StepRow } from "../features/agent/threadModel";
import { applyCliEvent } from "../services/ai/cliAgent/thread";
import type { AgentStep } from "../types";

const idle: Now = { running: false, pending: null, cwd: "/home/sam/atlas" };
const busy: Now = { ...idle, running: true };

const request = (output = "Fix the limiter"): AgentStep => ({ step: "separator", output });
const thought = (output: string): AgentStep => ({ step: "thought", output });
const ran = (command: string, output = "ok", payload = {}): AgentStep => ({
  step: "executed", output: `${command}\n---\n${output}`, payload: { tool: "execute_command", command, ...payload },
});
const running = (command: string): AgentStep => ({
  step: "executing", output: command, payload: { tool: "execute_command", command, startedAt: 5 },
});
const draft = (output: string): AgentStep => ({ step: "streaming", output, payload: { plainText: false } });
const check = (text: string, _nextCheckMs: number, _checkCount = 1): AgentStep => ({
  step: "read_terminal", output: `Checking terminal\n---\n${text}`, payload: { tool: "read_terminal", _nextCheckMs, _checkCount },
});
const todos = (...statuses: string[]): AgentStep => ({
  step: "plan", output: "", payload: { todos: statuses.map((status, i) => ({ content: `Item ${i + 1}`, status })) },
});

/** One line per item, the way it reads on screen. */
const say = (section: Section) =>
  section.items.map((item) => {
    if (item.kind === "step") return [item.state, [item.verb, item.folder + item.name].filter(Boolean).join(" "), item.result].filter(Boolean).join(" | ");
    if (item.kind === "plan") return `plan | ${item.todos.map((t) => t.status[0]).join("")}`;
    return `${item.kind} | ${item.text}`;
  });
const only = (steps: AgentStep[], now = idle) => say(readThread([request(), ...steps], now)[0]);

describe("readThread", () => {
  it("has nothing to show for an empty thread, and thinks before the first step arrives", () => {
    expect(readThread([], idle)).toEqual([]);
    expect(say(readThread([], busy)[0])).toEqual(["running | Thinking"]);
  });

  it("gives a thought to the step after it", () => {
    const [section] = readThread([request(), thought("Look at the count first."), ran("npm test", "24 passed")], idle);
    expect(say(section)).toEqual(["done | Ran npm test | 24 passed"]);
    expect((section.items[0] as StepRow).thought).toBe("Look at the count first.");
    expect(section.steps).toBe(1);
  });

  it("says for how long it thought before it answered, in the place where it was thinking", () => {
    const thinking: AgentStep = { step: "thinking", output: "**Reading the test**\n\nIt counts twice.", payload: { startedAt: 1000 } };
    const over: AgentStep = { ...thinking, payload: { startedAt: 1000, finishedAt: 7400 } };
    const words: AgentStep = { step: "streaming", output: "It counts", payload: { plainText: true } };
    const [now] = readThread([request(), thinking], busy);
    const [then] = readThread([request(), over, words], busy);
    expect(say(now)).toEqual(["running | Reading the test"]);
    expect(say(then)).toEqual(["quiet | Thought for 6.4 s", "answer | It counts"]);
    expect(then.items[0].key).toBe(now.items[0].key);
    expect(then.steps).toBe(0);
    expect(only([thought("Hm."), { step: "done", output: "Yes." }])).toEqual(["quiet | Thought about it", "answer | Yes."]);
  });

  it("ends a run in exactly one live row, which becomes the finished step in place", () => {
    const base = [request(), ran("ls")];
    const states: [AgentStep[], string][] = [
      [[], "running | Thinking"],
      [[{ step: "thinking", output: "Agent is thinking..." }], "running | Thinking"],
      [[draft('{"tool":"write_file","path":"/home/sam/atlas/src/a.ts","content":"one\\ntw')], "running | Writing src/a.ts"],
      [[draft('{"tool":"execute_command","command":"npm te')], "running | Thinking"],
      [[running("npm test")], "running | Running npm test"],
      [[ran("npm test", "Exit code 1:\n2 failed")], "failed | Ran npm test | 2 failed"],
    ];
    const keys = states.map(([more, last]) => {
      const items = readThread([...base, ...more], busy)[0].items;
      expect(say({ items } as Section)[1]).toBe(last);
      return items[1].key;
    });
    expect(new Set(keys).size).toBe(1);
  });

  it("shows the answer while it is written, in words or inside a tool call", () => {
    const words = only([{ step: "streaming", output: "It was **off", payload: { plainText: true } }], busy);
    const call = only([draft('{"tool":"final_answer","content":"It was **off')], busy);
    expect(words).toEqual(["answer | It was **off"]);
    expect(call).toEqual(words);
  });

  it("marks the step that waits for a yes, also before it has started", () => {
    expect(only([running("rm -rf build")], { ...busy, pending: "rm -rf build" })).toEqual(["waiting | Run rm -rf build | Waiting for you"]);
    expect(only([], { ...busy, pending: "Write file: /home/sam/atlas/src/a.ts" })).toEqual(["waiting | Write src/a.ts | Waiting for you"]);
  });

  it("says which keys, and what is to be stopped", () => {
    const asks = (pending: string, kind: Now["kind"]) => only([], { ...busy, pending, kind });
    expect(asks("[Ctrl+C][Enter]", "keys")).toEqual(["waiting | Press Ctrl+C, Enter | Waiting for you"]);
    expect(asks("yes[Enter]", "keys")).toEqual(["waiting | Type yes[Enter] in the terminal | Waiting for you"]);
    expect(asks("npm run dev", "stop")).toEqual(["waiting | Stop npm run dev | Waiting for you"]);
    expect(asks("?", "stop")).toEqual(["waiting | Stop what runs in the terminal | Waiting for you"]);
  });

  it("tells what goes on from what has ended, and names the terminal it looked at", () => {
    const starts: AgentStep = { step: "executed", output: "npm run api\n---\nlistening on 8080", payload: { tool: "run_in_terminal", command: "npm run api" } };
    const beside: AgentStep = { step: "beside", output: "Beside npm run dev" };
    const look: AgentStep = { step: "read_terminal", output: "Checking “npm run dev”: ready\n---\nready", payload: { tool: "read_terminal", terminal: 1 } };
    expect(only([beside, starts, look])).toEqual(["quiet | Working beside npm run dev", "done | Started npm run api", "done | Checked npm run dev"]);
  });

  it("reads steps that have no request, and typed commands after an answer", () => {
    expect(readThread([ran("ls")], idle)[0]).toMatchObject({ prompt: "", steps: 1 });
    const typed: AgentStep = { step: "executed", output: "git status\n---\nnothing to commit" };
    const sections = readThread([request(), { step: "done", output: "Done." }, typed], idle);
    expect(sections.map((s) => s.prompt)).toEqual(["Fix the limiter", ""]);
    expect((sections[1].items[0] as StepRow).startsOpen).toBe(true);
  });

  it("says where a stopped run was, and keeps the words it had", () => {
    const stopped = (output: string, payload?: object): AgentStep => ({ step: "stopped", output, payload });
    expect(only([stopped("npm test", { tool: "execute_command" })])).toEqual(["quiet | Stopped running npm test", "ending | Stopped"]);
    expect(only([stopped("It was", { plainText: true })])).toEqual(["answer | It was", "ending | Stopped"]);
    expect(only([stopped('{"tool":"write_file","path":"a.ts"', { plainText: false })])).toEqual(["ending | Stopped"]);
  });

  it("shows one plan, where it first appeared, with its latest state", () => {
    expect(only([ran("ls"), todos("in_progress", "pending"), ran("pwd"), todos("completed", "in_progress")])).toEqual([
      "done | Ran ls", "plan | ci", "done | Ran pwd",
    ]);
  });

  it("keeps a failed step next to the one that worked", () => {
    expect(only([ran("npm test", "Exit code 1:\n1 failed"), ran("npm test", "24 passed"), { step: "done", output: "Fixed." }])).toEqual([
      "failed | Ran npm test | 1 failed", "done | Ran npm test | 24 passed", "answer | Fixed.",
    ]);
  });

  it("merges checks of the terminal that follow each other", () => {
    const steps = [check("building", 0), thought("Not yet."), check("building", 4000, 2)];
    const [section] = readThread([request(), ...steps], busy);
    expect(say(section)).toEqual(["running | Checking the terminal"]);
    expect(section.items[0]).toMatchObject({ nextCheck: 4000, tail: "building", thought: "Not yet." });
    expect(only([...steps, ran("ls"), check("ready", 0)])).toEqual([
      "done | Checked the terminal | 2 times", "done | Ran ls", "done | Checked the terminal",
    ]);
  });

  it("says an error once, in plain words, and not as a step", () => {
    const steps: AgentStep[] = [{ step: "error", output: "429 rate limit" }, { step: "failed", output: "Error: 429 rate limit reached" }];
    const [section] = readThread([request(), ...steps], idle);
    expect(section.items).toHaveLength(1);
    expect(section.items[0]).toMatchObject({ kind: "ending", stopped: false, detail: "429 rate limit reached" });
  });

  it("leaves everything that did not change the same object", () => {
    const first = [request("One"), ran("ls"), { step: "done", output: "Yes." }, request("Two"), ran("pwd")];
    const before = readThread([...first, draft('{"tool":"final_answer","content":"It')], busy);
    const after = readThread([...first, draft('{"tool":"final_answer","content":"It was')], busy, before);
    expect(after[0]).toBe(before[0]);
    expect(after[1].items[0]).toBe(before[1].items[0]);
    expect(after[1].items[1]).not.toBe(before[1].items[1]);
    expect(after[1].items[1].key).toBe(before[1].items[1].key);
  });

  it("starts with a later request and takes the older ones in later, without touching what is there", () => {
    const steps = ["One", "Two", "Three"].flatMap((name) => [request(name), ran(`echo ${name}`)]);
    const whole = readThread(steps, idle);
    const end = readThread(steps, idle, [], 2);
    expect(end).toEqual([whole[2]]);
    const all = readThread(steps, idle, end, 0);
    expect(all).toEqual(whole);
    expect(all[2]).toBe(end[0]);
    expect([countSections(steps, false), countSections([], true), countSections([], false)]).toEqual([3, 1, 0]);
  });

  it("says what a long command was for, but shows the command itself before a yes", () => {
    const long = "cd /home/sam/atlas && npm test -- --reporter=dot --run src/cart.test.ts 2>&1 | tail -40";
    const uses = (command: string) => applyCliEvent([], { type: "tool_start", id: "a", name: "Bash", input: { command, description: "Run the tests of the cart" } });
    const ends = (command: string) => applyCliEvent(uses(command), { type: "tool_end", id: "a", output: "14 passed", isError: false });
    expect(only(ends(long))).toEqual(["done | Run the tests of the cart | 14 passed"]);
    expect(only(uses(long), busy)).toEqual(["running | Run the tests of the cart"]);
    expect(only(uses(long), { ...busy, pending: long })).toEqual([expect.stringMatching(/^waiting \| Run npm test -- --reporter=dot .*\| Waiting for you$/)]);
    expect(only(ends("npm test"))).toEqual(["done | Ran npm test | 14 passed"]);
  });

  it("reads what a command line agent reports", () => {
    const steps = [
      { type: "text", text: "I'll look at the test first." },
      { type: "tool_start", id: "1", name: "Grep", input: { pattern: "burst", path: "/home/sam/atlas/src" } },
      { type: "tool_end", id: "1", output: "Found 2 matches", isError: false },
      { type: "tool_start", id: "2", name: "Edit", input: { file_path: "/home/sam/atlas/src/a.ts" } },
      { type: "tool_end", id: "2", output: "", isError: false },
      { type: "result", text: "Done.", isError: false },
    ].reduce((thread, event) => applyCliEvent(thread, event as Parameters<typeof applyCliEvent>[1]), [request()]);
    expect(say(readThread(steps, idle)[0])).toEqual([
      "message | I'll look at the test first.", "done | Searched for burst in src | 2 matches", "done | Edited src/a.ts", "answer | Done.",
    ]);
  });
});
