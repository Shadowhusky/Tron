import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiService, forgetWays } from "../services/ai";
import { claudeOf } from "../services/ai/claude";
import { forgetRefusals } from "../services/ai/refusals";
import type { AIConfig } from "../types";
import { inferContextTokens } from "../utils/modelContext";

// Every kind of question that Tron asks a model, put to servers that are as strict as the documentation of the real ones.

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any JSON
type Body = Record<string, any>;
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refuse = (message: string, status = 400) => json({ error: { message } }, status);
const lines = (events: object[], start = "data: ", last = "data: [DONE]\n\n") =>
  new Response(events.map((event) => `${start}${JSON.stringify(event)}\n\n`).join("") + last, { headers: { "content-type": "text/event-stream" } });

const asked: { url: string; body: Body }[] = [];
let answer: (body: Body) => string;

/** A model that thinks first, and whose thoughts take what they need of the limit. */
const THOUGHTS = 1_500;

const openai = (body: Body) => {
  if ("max_tokens" in body) return refuse("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.");
  if (/codex/.test(body.model)) return refuse("This model is only supported in v1/responses and not in v1/chat/completions.", 404);
  if ("reasoning_effort" in body && !/^(o\d|gpt-[5-9])/.test(body.model)) return refuse("Unrecognized request argument supplied: reasoning_effort");
  if (body.model.includes("pro") && body.reasoning_effort && body.reasoning_effort !== "high") return refuse("Unsupported value: 'reasoning_effort' does not support 'low' with this model. Supported values are: 'high'.");
  if (/^(o\d|gpt-[5-9])/.test(body.model) && body.max_completion_tokens < THOUGHTS) return lines([{ choices: [{ delta: {}, finish_reason: "length" }] }]);
  return lines([{ choices: [{ delta: { content: answer(body) } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }]);
};

/** An organization has to be verified before OpenAI tells it what its models think, and some before it gets answers in pieces. */
let organization: "verified" | "new" | "not even streams";
/** Keys can be made that only reach /chat/completions. */
let isLimited: boolean;

const responses = (body: Body) => {
  if (isLimited) return refuse("You have insufficient permissions for this operation. Missing scopes: api.responses.write. Check that you have the correct role in your organization.", 401);
  if ("messages" in body || "reasoning_effort" in body || "response_format" in body) return refuse("Unknown parameter");
  if (body.text?.format && !/json/i.test(JSON.stringify(body.input))) return refuse("Response input messages must contain the word 'json' in some form to use 'text.format' of type 'json_object'.");
  if (body.model.includes("pro") && body.reasoning?.effort && body.reasoning.effort !== "high") return refuse("Unsupported value: 'reasoning.effort' does not support 'low' with this model. Supported values are: 'high'.");
  if (body.reasoning?.summary && organization !== "verified") return refuse("Your organization must be verified to generate reasoning summaries. Please go to: https://platform.openai.com/settings/organization/general and click on Verify Organization.");
  if (body.stream && organization === "not even streams") return refuse("Your organization must be verified to stream this model. Please go to: https://platform.openai.com/settings/organization/general and click on Verify Organization.");
  if (body.max_output_tokens < THOUGHTS) return lines([{ type: "response.incomplete", response: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } }], "data: ", "");
  const parts = body.reasoning?.summary ? ["**Reading the request**\n\nThey ask where they are.", "**Choosing a command**\n\npwd says it."] : [];
  const thought = { id: "rs_1", type: "reasoning", summary: parts.map((text) => ({ type: "summary_text", text })) };
  const said = { id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", annotations: [], text: answer(body) }] };
  if (!body.stream) return json({ id: "resp_1", object: "response", status: "completed", error: null, output: [thought, said] });
  const events = [
    { type: "response.created", response: { status: "in_progress", error: null } },
    { type: "response.output_item.added", output_index: 0, item: { ...thought, summary: [] } },
    ...parts.flatMap((text, summary_index) => [
      { type: "response.reasoning_summary_part.added", summary_index, part: { type: "summary_text", text: "" } },
      { type: "response.reasoning_summary_text.delta", summary_index, delta: text.slice(0, 9) },
      { type: "response.reasoning_summary_text.delta", summary_index, delta: text.slice(9) },
      { type: "response.reasoning_summary_text.done", summary_index, text },
    ]),
    { type: "response.output_item.done", output_index: 0, item: thought },
    { type: "response.output_item.added", output_index: 1, item: { ...said, content: [] } },
    { type: "response.output_text.delta", delta: said.content[0].text },
    { type: "response.output_text.done", text: said.content[0].text },
    { type: "response.output_item.done", output_index: 1, item: said },
    { type: "response.completed", response: { status: "completed", error: null, output: [thought, said] } },
  ];
  return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
};

const claude = (body: Body) => {
  const { family, version, most } = claudeOf(body.model)!;
  const thinking = body.thinking?.type;
  if (body.max_tokens > most) return refuse(`max_tokens: ${body.max_tokens} > ${most}, which is the maximum allowed number of output tokens for ${body.model}`);
  if (version >= 4.7 && thinking === "enabled") return refuse('"thinking.type.enabled" is not supported for this model. Use "thinking.type.adaptive".');
  if (version < 4.6 && (thinking === "adaptive" || body.output_config)) return refuse("This model does not support the effort parameter.");
  if (thinking === "disabled" && (version >= 5.5 ? family !== "haiku" : family === "fable")) return refuse("thinking.type.disabled is not supported for this model.");
  if (body.messages.some((m: Body) => m.role === "system")) return refuse("messages: Unexpected role \"system\"");
  const thinks = version >= 5 && !["disabled", "between_tools"].includes(thinking);
  if (thinks && body.max_tokens < THOUGHTS) return lines([{ type: "message_delta", delta: { stop_reason: "max_tokens" } }], "data: ", "");
  return lines(
    [
      { type: "message_start", message: {} },
      ...(thinks ? [{ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } }, { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: body.thinking?.display === "summarized" ? "Let me see." : "" } }] : []),
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: answer(body) } },
      { type: "message_delta", delta: { stop_reason: "end_turn" } },
      { type: "message_stop" },
    ],
    "data: ",
    "",
  );
};

const qwen = (body: Body) => {
  if (body.response_format && ("max_tokens" in body || body.enable_thinking !== false)) return refuse("<400> InternalError.Algo.InvalidParameter: Json mode response is not supported when enable_thinking is true");
  return lines([{ choices: [{ delta: { reasoning_content: "Hm." } }] }, { choices: [{ delta: { content: answer(body) }, finish_reason: "stop" }] }]);
};
const minimax = (body: Body) => (body.response_format ? refuse("invalid params: response_format") : lines([{ choices: [{ delta: { content: answer(body) }, finish_reason: "stop" }] }]));

/** Ollama on a computer with little memory: 4,096 tokens, unless a request says more. */
const loaded = new Map<string, number>();
const loads: number[] = [];
const ollama = (path: string, body: Body) => {
  const load = (room = 4096) => {
    if (loaded.get(body.model) !== room) loads.push(room);
    loaded.set(body.model, room);
  };
  if (path === "/api/ps") return json({ models: [...loaded].map(([name, context_length]) => ({ name, context_length })) });
  if (path === "/api/show") return json({ model_info: { "general.architecture": "qwen3", "qwen3.context_length": 40_960 } });
  if (path === "/api/generate") return load(), json({ done: true, done_reason: "load" });
  if (body.think && !body.model.includes("qwen3")) return json({ error: `"${body.model}" does not support thinking` }, 400);
  load(body.options?.num_ctx);
  return lines([{ message: { content: answer(body) } }, { message: { content: "" }, done: true, done_reason: "stop" }], "", "");
};

const servers: [string, (path: string, body: Body) => Response][] = [
  ["https://api.openai.com/v1/responses", (_, body) => responses(body)],
  ["https://api.openai.com/", (_, body) => openai(body)],
  ["https://api.anthropic.com/v1/messages", (_, body) => claude(body)],
  ["https://dashscope-intl.aliyuncs.com/", (_, body) => qwen(body)],
  ["https://api.minimax.io/", (_, body) => minimax(body)],
  ["http://localhost:11434", ollama],
];

beforeEach(() => {
  asked.length = 0;
  loads.length = 0;
  loaded.clear();
  forgetRefusals();
  forgetWays();
  organization = "verified";
  isLimited = false;
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const [, serve] = servers.find(([address]) => url.startsWith(address))!;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    asked.push({ url, body });
    return serve(new URL(url).pathname, body);
  });
});
afterEach(() => vi.unstubAllGlobals());

const MODELS: AIConfig[] = [
  { provider: "openai", model: "gpt-5.6-luna", apiKey: "k" },
  { provider: "openai", model: "gpt-5.5-pro", apiKey: "k" },
  { provider: "openai", model: "gpt-5.3-codex", apiKey: "k" },
  { provider: "openai", model: "gpt-4o", apiKey: "k" },
  { provider: "anthropic", model: "claude-opus-5-5", apiKey: "k" },
  { provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "k" },
  { provider: "anthropic", model: "claude-sonnet-5", apiKey: "k" },
  { provider: "anthropic", model: "claude-fable-5-2", apiKey: "k" },
  { provider: "anthropic", model: "claude-haiku-4-5", apiKey: "k" },
  { provider: "qwen", model: "qwen3.7-flash", apiKey: "k" },
  { provider: "minimax", model: "MiniMax-M2.5", apiKey: "k" },
  { provider: "ollama", model: "qwen3:8b" },
  { provider: "ollama", model: "llama3.2:latest" },
];

describe.each(MODELS.map((cfg) => [cfg.model, cfg] as const))("%s", (_, cfg) => {
  it("names a session, and guesses what comes next", async () => {
    answer = () => '"Fix the login."\n';
    expect(await aiService.generateTabTitle("The login is broken, fix it", cfg)).toBe("Fix the login");
    expect(await aiService.generateTabName("$ npm run dev", cfg)).toBe("Fix the login");
    answer = () => "`git push`";
    expect(await aiService.generatePlaceholder("$ git commit -m x", cfg)).toBe("git push");
  });

  it("shows nobody a call for a tool that it made instead", async () => {
    for (const call of ['{"tool":"execute_command","command":"npm test"}', '{\n  "command": "npm test"\n}', "<tool_call>\n<function=execute_command>\n<parameter=command>npm test</parameter>\n</function>\n</tool_call>"]) {
      answer = () => call;
      expect(await aiService.generatePlaceholder("$ git commit -m x", cfg), call).toBe("");
      expect(await aiService.generateTabName("$ npm run dev", cfg), call).toBe("");
    }
  });

  it("makes a long session short", async () => {
    answer = () => "They built it.";
    expect(await aiService.summarizeContext("make\n".repeat(500), cfg)).toBe("They built it.");
  });

  it("decides whether something is to be done", async () => {
    answer = () => '{"work": true}';
    expect(await aiService.asksForWork("rename total to sum", [], cfg)).toBe(true);
  });

  it("finds the command for a wish, thinking or not", async () => {
    answer = () => "COMMAND: ls -la\nTEXT: Lists the files.";
    for (const thinking of [true, false]) {
      expect(await aiService.generateCommand("list files", undefined, undefined, cfg, undefined, { thinking })).toBe("COMMAND: ls -la\nTEXT: Lists the files.");
    }
  });

  it("answers about a picture, in the form that its provider takes", async () => {
    answer = () => "A cat.";
    const picture = { base64: "AAAA", mediaType: "image/png", name: "cat.png" } as never;
    let said = "";
    expect(await aiService.streamAnswer("What is it?", [picture], (token) => (said += token), "Answer.", cfg)).toMatchObject({ content: "A cat." });
    expect(said).toBe("A cat.");
    const { url, body } = asked.at(-1)!;
    const last = (body.messages ?? body.input).at(-1);
    if (cfg.provider === "ollama") expect(last).toEqual({ role: "user", content: "What is it?", images: ["AAAA"] });
    else expect(last.content.map((part: Body) => part.type)).toEqual(cfg.provider === "anthropic" ? ["image", "text"] : url.endsWith("/responses") ? ["input_text", "input_image"] : ["text", "image_url"]);
  });
});

describe("the agent", () => {
  it("works with its tools on a request that came with a picture", async () => {
    const cfg: AIConfig = { provider: "openai", model: "gpt-5.6-luna", apiKey: "k" };
    let turn = 0;
    answer = () => JSON.stringify(turn++ ? { tool: "final_answer", content: "It is /srv." } : { tool: "execute_command", command: "pwd" });
    const ran: string[] = [];
    const picture = { base64: "AAAA", mediaType: "image/png", name: "error.png" };
    const result = await aiService.runAgent("Fix this", async (command) => (ran.push(command), "/srv"), () => {}, async () => "", () => {}, cfg, undefined, true, undefined, [picture], { rawUserTask: "Fix this" });
    expect(result).toMatchObject({ success: true, message: "It is /srv." });
    expect(ran).toEqual(["pwd"]);
    // Every step sees it, not only the first.
    for (const { body } of asked) expect(body.input[1].content.map((part: Body) => part.type)).toEqual(["input_text", "input_image"]);
  });

  const run = (cfg: AIConfig, thinking = true) => {
    const steps: string[] = [];
    let turn = 0;
    answer = () => JSON.stringify(turn++ ? { tool: "final_answer", content: "It is /srv." } : { tool: "execute_command", command: "pwd" });
    return aiService
      .runAgent("Where am I?", async () => "/srv", () => {}, async () => "", (step, output) => void steps.push(`${step}: ${output}`), cfg, undefined, thinking, undefined, undefined, { rawUserTask: "Where am I?" })
      .then((result) => ({ result, steps }));
  };

  it.each(MODELS.map((cfg) => [cfg.model, cfg] as const))("works with %s", async (_, cfg) => {
    const { result, steps } = await run(cfg);
    expect(result).toMatchObject({ success: true, message: "It is /srv." });
    expect(steps.filter((step) => step.startsWith("failed"))).toEqual([]);
  });

  it("asks a server only once for what it refuses", async () => {
    await run({ provider: "openai", model: "gpt-5.5-pro", apiKey: "k" });
    expect(asked.map(({ body }) => body.reasoning)).toEqual([{ effort: "medium", summary: "auto" }, { summary: "auto" }, { summary: "auto" }]);
  });

  describe("with OpenAI", () => {
    const luna: AIConfig = { provider: "openai", model: "gpt-5.6-luna", apiKey: "k" };
    const thought = "**Reading the request**\n\nThey ask where they are.\n\n**Choosing a command**\n\npwd says it.";
    const paths = () => asked.map(({ url }) => new URL(url).pathname);

    it("shows what the model thinks", async () => {
      const { steps } = await run(luna);
      expect(steps).toContain(`thinking_complete: ${thought}`);
      expect(paths()).toEqual(["/v1/responses", "/v1/responses"]);
      expect(asked[0].body).toMatchObject({ store: false, reasoning: { effort: "medium", summary: "auto" }, text: { format: { type: "json_object" } } });
    });

    it("works without the thoughts for an organization that is not verified, and asks for them once", async () => {
      organization = "new";
      const { result, steps } = await run(luna);
      expect(result).toMatchObject({ success: true, message: "It is /srv." });
      expect(steps.filter((step) => step.startsWith("failed"))).toEqual([]);
      expect(asked.map(({ body }) => body.reasoning)).toEqual([{ effort: "medium", summary: "auto" }, { effort: "medium" }, { effort: "medium" }]);
    });

    it("takes answers in one piece where OpenAI sends no others", async () => {
      organization = "not even streams";
      expect((await run(luna)).result).toMatchObject({ success: true, message: "It is /srv." });
      expect(asked.map(({ body }) => body.stream)).toEqual([true, true, false, false]);
      let said = "";
      answer = () => "A cat.";
      expect(await aiService.streamAnswer("What is it?", [], (token) => (said += token), "Answer.", luna)).toMatchObject({ content: "A cat." });
      expect(said).toBe("A cat.");
    });

    it("goes back to the way that a limited key may take, once", async () => {
      isLimited = true;
      expect((await run(luna)).result).toMatchObject({ success: true, message: "It is /srv." });
      expect(paths()).toEqual(["/v1/responses", "/v1/chat/completions", "/v1/chat/completions"]);
    });

    it("says why an answer has failed", async () => {
      vi.stubGlobal("fetch", async () => lines([{ type: "response.created" }, { type: "response.failed", response: { status: "failed", error: { code: "server_error", message: "The model is overloaded." } } }], "data: ", ""));
      await expect(aiService.streamAnswer("What is it?", [], () => {}, "Answer.", luna)).rejects.toThrow("The model is overloaded.");
      vi.stubGlobal("fetch", async () => lines([{ type: "error", code: "rate_limit_exceeded", message: "Slow down." }], "data: ", ""));
      await expect(aiService.streamAnswer("What is it?", [], () => {}, "Answer.", luna)).rejects.toThrow("Slow down.");
    });
  });

  it("shows what Claude thinks, and has it read again from the cache what it knows", async () => {
    const { steps } = await run({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "k" });
    expect(steps).toContain("thinking_complete: Let me see.");
    const [first, second] = asked.map(({ body }) => body);
    const mark = { type: "ephemeral" };
    expect(first.system.at(-1).cache_control).toEqual(mark);
    expect(first.messages.at(-1).content.at(-1).cache_control).toEqual(mark);
    // What was sent before comes again letter by letter, so the cache holds.
    const plain = (body: Body) => JSON.stringify(body.messages, (key, value) => (key === "cache_control" ? undefined : Array.isArray(value) && value.length === 1 && value[0].type === "text" ? value[0].text : value));
    expect(plain(second).startsWith(plain(first).slice(0, -1))).toBe(true);
  });

  it("gives a model in Ollama the room it needs, and loads it once for that", async () => {
    const cfg: AIConfig = { provider: "ollama", model: "qwen3:4b" };
    await run(cfg);
    answer = () => "Name";
    await aiService.generateTabTitle("x", cfg);
    expect(loads).toEqual([4096, 16_384]);
    expect(inferContextTokens("qwen3:4b")).toBe(16_384);
    expect(asked.filter(({ url }) => url.endsWith("/api/chat")).map(({ body }) => body.options.num_ctx)).toEqual([16_384, 16_384, 16_384]);
  });

  it("goes on when the conversation was too long for the model", async () => {
    const cfg: AIConfig = { provider: "openai", model: "gpt-4o", apiKey: "k" };
    const real = globalThis.fetch;
    let refused = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const { messages } = JSON.parse(String(init.body));
      if (messages.length > 8 && JSON.stringify(messages).length > 40_000) {
        refused++;
        return refuse("This model's maximum context length is 12000 tokens. However, your messages resulted in 14000 tokens.");
      }
      return real(url, init);
    });
    let turn = 0;
    const steps: string[] = [];
    const work = aiService.runAgent(
      "Look at everything", async () => "x".repeat(6_000), () => {}, async () => "", (step, output) => void steps.push(`${step}: ${output}`), cfg, undefined, true, undefined, undefined, { rawUserTask: "Look at everything" },
    );
    answer = () => JSON.stringify(turn++ < 9 ? { tool: "execute_command", command: `cat part-${turn}` } : { tool: "final_answer", content: "I have seen it all." });
    expect([await work, steps]).toMatchObject([{ success: true, message: "I have seen it all." }, expect.anything()]);
    expect(refused).toBeGreaterThan(0);
    expect(steps.filter((step) => /^(failed|error)/.test(step))).toEqual([]);
    expect(inferContextTokens("gpt-4o")).toBe(12_000);
  });

  it("says in words that Claude declined, and does not ask again", async () => {
    vi.stubGlobal("fetch", async () => (asked.push({ url: "", body: {} }), lines([{ type: "message_delta", delta: { stop_reason: "refusal" } }, { type: "message_stop" }], "data: ", "")));
    const { result } = await run({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "k" });
    expect(result).toMatchObject({ success: false, message: expect.stringContaining("declined") });
    expect(asked).toHaveLength(1);
  });
});
