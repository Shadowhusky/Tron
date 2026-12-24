import { beforeEach, describe, expect, it, vi } from "vitest";
import { aiService, forgetWays } from "../services/ai";
import { reminder } from "../services/ai/agent/reminder";
import { makeRoom } from "../services/ai/agent/room";
import { keep, keptBy } from "../services/ai/agent/kept";
import { forgetRefusals } from "../services/ai/refusals";
import type { Block, Message } from "../services/ai/claude";
import type { AIConfig } from "../types";

// A model goes on from what it thought before. Its provider only takes the thoughts back while everything before them is
// as it was, letter by letter, so the conversation may only grow.

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any JSON
type Body = Record<string, any>;

const PLAN = (done: number) => ["Look", "Repair", "Test"].map((content, i) => ({ content, status: i < done ? "completed" : i === done ? "in_progress" : "pending" }));
/** One call after another, with a plan, things that fail and things to remember. */
const CALLS: object[] = [
  { tool: "todo_write", todos: PLAN(0) },
  { tool: "execute_command", command: "ls" },
  { tool: "execute_command", command: "fail one" },
  { tool: "remember", content: "The port is 4100" },
  { tool: "execute_command", command: "cat package.json" },
  { tool: "todo_write", todos: PLAN(1) },
  ...Array.from({ length: 9 }, (_, i) => ({ tool: "execute_command", command: `sed -n ${i}p server.js` })),
  { tool: "execute_command", command: "fail two" },
  { tool: "todo_write", todos: PLAN(2) },
  { tool: "execute_command", command: "npm test" },
  { tool: "todo_write", todos: PLAN(3) },
  { tool: "final_answer", content: "The server starts again, and its tests pass." },
];

const plain = (value: unknown) => JSON.stringify(value, (key, part) => (key === "cache_control" ? undefined : part));
/** Text alone and text in a block are the same. */
const evened = (messages: Body[]) => messages.map(({ role, content }) => ({ role, content: typeof content === "string" ? [{ type: "text", text: content }] : content }));
/** Of what went before, all but the thoughts, which have a chain of their own. */
const seal = (before: unknown[]) => {
  const text = plain(before.filter((item) => (item as Body).type !== "reasoning"));
  let sum = 7;
  for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) >>> 0;
  return `${sum}-${text.length}`;
};

const requests: Body[] = [];
let refused: string[];
let step: number;
let takesThoughts: boolean;

const stream = (events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const refuse = (message: string) => {
  refused.push(message);
  return new Response(JSON.stringify({ error: { message } }), { status: 400, headers: { "content-type": "application/json" } });
};
const next = () => JSON.stringify(CALLS[Math.min(step++, CALLS.length - 1)], null, 1);

const claude = (body: Body) => {
  const messages = evened(body.messages);
  const said = [{ system: body.system }, ...messages.map(({ role, content }) => ({ role, content: content.filter(({ type }: Body) => type !== "thinking") }))];
  for (const [i, { content }] of messages.entries())
    for (const [j, block] of content.entries())
      if (block.type === "thinking" && (!takesThoughts || block.signature !== seal(said.slice(0, i + 1)))) return refuse(`messages.${i}.content.${j}: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation.`);
  const signature = seal(said);
  return stream([
    { type: "message_start" },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Hm." } },
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature } },
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: next() } },
    { type: "message_delta", delta: { stop_reason: "end_turn" } },
    { type: "message_stop" },
  ]);
};

let dropped: number;
const openai = (body: Body) => {
  for (const [i, item] of body.input.entries()) {
    if (item.type !== "reasoning") continue;
    if (!takesThoughts) return refuse("The encrypted content for item rs_1 could not be verified.");
    if (item.encrypted_content !== seal(body.input.slice(0, i))) dropped++;
  }
  const thought = { id: `rs_${step}`, type: "reasoning", summary: [], encrypted_content: seal(body.input) };
  const said = { id: `msg_${step}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", annotations: [], text: next() }] };
  return stream([
    { type: "response.output_item.done", item: thought },
    { type: "response.output_text.delta", delta: said.content[0].text },
    { type: "response.output_item.done", item: said },
    { type: "response.completed", response: { status: "completed" } },
  ]);
};

const chat = () => stream([{ choices: [{ delta: { content: next() }, finish_reason: "stop" }] }]);

beforeEach(() => {
  requests.length = 0;
  refused = [];
  step = 0;
  dropped = 0;
  takesThoughts = true;
  forgetRefusals();
  forgetWays();
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push(body);
    return url.endsWith("/v1/messages") ? claude(body) : url.endsWith("/v1/responses") ? openai(body) : chat();
  });
});

const run = (cfg: AIConfig, output = "ok") =>
  aiService.runAgent(
    "Repair the server", async (command) => { if (command.startsWith("fail")) throw new Error("exit 1"); return output; }, () => {}, async () => "$ ", () => {}, cfg, undefined, true, undefined, undefined, { rawUserTask: "Repair the server" },
  );
const talk = (body: Body): Body[] => body.input ?? evened(body.messages);
const thoughtsIn = (body: Body) => talk(body).flatMap((item) => (Array.isArray(item.content) ? [item, ...item.content] : [item])).filter(({ type }) => type === "thinking" || type === "reasoning").length;

const OPUS: AIConfig = { provider: "anthropic", model: "claude-opus-5-5", apiKey: "k" };
const LUNA: AIConfig = { provider: "openai", model: "gpt-5.6-luna", apiKey: "k" };
const LOCAL: AIConfig = { provider: "lmstudio", model: "qwen3.8", baseUrl: "http://127.0.0.1:1234", contextWindow: 400_000 };

describe("a long run", () => {
  it.each([["Claude", OPUS], ["OpenAI", LUNA], ["a model at home", LOCAL]] as const)("only adds to the conversation with %s", async (_, cfg) => {
    expect(await run(cfg)).toMatchObject({ success: true, message: "The server starts again, and its tests pass." });
    expect(requests).toHaveLength(CALLS.length);
    for (const [i, body] of requests.entries()) {
      const before = i ? plain(talk(requests[i - 1])).slice(0, -1) : "";
      expect(plain(talk(body)).startsWith(before), `request ${i + 1}`).toBe(true);
      expect(thoughtsIn(body)).toBe(cfg === LOCAL ? 0 : i);
    }
    expect([refused, dropped]).toEqual([[], 0]);
    // The model reads its own words again, not what Tron made of them.
    expect(plain(talk(requests[1]))).toContain(JSON.stringify(JSON.stringify(CALLS[0], null, 1)).slice(1, -1));
  });

  it.each([["Claude", OPUS], ["OpenAI", LUNA]] as const)("starts the thoughts of %s anew when room is made", async (_, cfg) => {
    expect(await run({ ...cfg, contextWindow: 90_000 }, "x".repeat(9_000))).toMatchObject({ success: true });
    expect([refused, dropped]).toEqual([[], 0]);
    const kept = requests.map(thoughtsIn);
    expect(kept).toContain(5);
    expect(Math.max(...kept)).toBeLessThan(CALLS.length - 1);
  });

  it.each([["Claude", OPUS], ["OpenAI", LUNA]] as const)("goes on without the thoughts when %s does not take them back", async (_, cfg) => {
    takesThoughts = false;
    expect(await run(cfg)).toMatchObject({ success: true });
    expect(refused).toHaveLength(1);
    expect(thoughtsIn(requests.at(-1)!)).toBe(0);
  });
});

describe("the reminder", () => {
  const todos = PLAN(1) as Parameters<typeof reminder>[1]["todos"];
  const said = (history: Message[], more: Partial<Parameters<typeof reminder>[1]> = {}) => reminder(history, { todos, memory: [], sincePlan: 0, ...more });
  const works = (n: number): Message[] => Array.from({ length: n }, (_, i): Message[] => [{ role: "assistant", content: `{"tool":"execute_command","command":"${i}"}` }, { role: "user", content: "ok" }]).flat();

  it("says the plan, and the same again only after a few steps", () => {
    const history = works(1);
    const first = said(history)!;
    expect(first.content).toContain("[PLAN]\n✓ 1. Look\n→ 2. Repair\n○ 3. Test\n");
    history.push(first, ...works(4));
    expect(said(history)).toBeNull();
    expect(said([...history, ...works(1)])).toEqual(first);
  });

  it("says at once what is new, and nothing when something is over", () => {
    const history = [...works(1), said([], { memory: ["The port is\n4100"] })!];
    expect(said(history, { memory: ["The port is\n4100"] })).toBeNull();
    expect(said(history, { memory: [] })).toBeNull();
    expect(said(history, { memory: ["The port is\n4100", "Use pnpm"] })!.content).toContain("- The port is 4100\n- Use pnpm\n");
    const failed: Message[] = [{ role: "assistant", content: '{"tool":"execute_command","command":"make\\nall"}' }, { role: "user", content: "<tool_use_error>execute_command failed: no rule\nto make</tool_use_error>" }];
    const again = said([...history, ...failed], { memory: [] })!;
    expect(again.content).toContain("[FAILED ATTEMPTS — do not retry these verbatim]\n- execute_command make all → no rule to make\n");
    expect(said([...history, ...failed, again], { memory: [] })).toBeNull();
  });

  it("has nothing to say without a plan, failures and notes", () => {
    expect(said(works(20), { todos: [] })).toBeNull();
  });

  it("asks about a plan that nobody has touched for long", () => {
    expect(said([], { sincePlan: 7 })!.content).toContain('still shows "Repair" as unfinished, 7 steps ago');
    expect(said([], { todos: PLAN(3) as typeof todos, sincePlan: 7 })!.content).not.toContain("unfinished");
  });
});

it("room is made of reminders and thoughts first, which count for what they are", () => {
  const thought: Block[] = [{ type: "thinking", thinking: "", signature: "s".repeat(50_000) }, { type: "text", text: "{}" }];
  const history: Message[] = [{ role: "system", content: "Rules" }, { role: "user", content: "The request" }, keep({ role: "assistant", content: "{}" }, "anthropic", thought), { role: "user", content: "[STATE_REMINDER]\n[PLAN]" }];
  expect(keptBy("anthropic", history[2])).toBe(thought);
  expect(keptBy("openai", history[2])).toBeUndefined();
  expect(makeRoom(history, 20_000)).toBe(false);
  expect(makeRoom(history, 12_000)).toBe(true);
  expect(history.map(({ content }) => content)).toEqual(["Rules", "The request", "{}"]);
  expect(keptBy("anthropic", history[2])).toBeUndefined();
});
