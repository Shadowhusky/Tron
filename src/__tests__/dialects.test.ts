import { beforeEach, describe, expect, it } from "vitest";
import { canSee, canThink, chatRequest } from "../services/ai/dialects";
import { adjusted, forgetRefusals, relent } from "../services/ai/refusals";
import { AGENT_TOOLS } from "../services/ai/toolSchemas";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any JSON
type Body = Record<string, any>;
const talk = [{ role: "system", content: "Answer in JSON." }, { role: "user", content: "Hi" }];

/** What each provider refuses, as its documentation has it. */
const REFUSES: Record<string, (body: Body) => string | false> = {
  openai: ({ model, ...body }) =>
    ("max_tokens" in body && "'max_tokens' is not supported") ||
    ("reasoning_effort" in body && !/^(o\d|gpt-([5-9]|\d\d))/.test(model) && "Unrecognized request argument: reasoning_effort") ||
    (["none", "minimal"].includes(body.reasoning_effort) && "not a supported effort"),
  gemini: (body) => ["none", "minimal"].includes(body.reasoning_effort) && "Thinking cannot be turned off",
  deepseek: (body) => "enable_search" in body && "unknown field",
  kimi: ({ model, ...body }) =>
    (/k3/.test(model) && "thinking" in body && "K3 does not use thinking") ||
    (/k2\.7-code/.test(model) && body.thinking?.type === "disabled" && "only enabled is accepted") ||
    (!/k3/.test(model) && "reasoning_effort" in body && "unknown field"),
  qwen: (body) => "response_format" in body && (("max_tokens" in body && "Do not set max_tokens") || (body.enable_thinking !== false && "JSON only in non-thinking mode")),
  minimax: (body) => ("response_format" in body && "only supported by MiniMax-Text-01") || ("max_tokens" in body && "deprecated"),
};

const MODELS: [provider: string, models: string[]][] = [
  ["openai", ["gpt-5.6-luna", "gpt-6.2-astra", "o4-mini", "gpt-4.1", "gpt-4o"]],
  ["gemini", ["gemini-3.6-flash", "gemini-2.5-pro", "gemini-4-neon", "gemini-2.0-flash"]],
  ["deepseek", ["deepseek-v4-pro", "deepseek-flash"]],
  ["kimi", ["kimi-k3", "kimi-k3.1-pro", "kimi-k2.7-code", "kimi-k2.6", "moonshot-v1-128k"]],
  ["qwen", ["qwen3.7-flash", "qwen4-max", "qwen-plus"]],
  ["glm", ["glm-5.4", "glm-4.7"]],
  ["minimax", ["MiniMax-M2.5"]],
];

describe("a request in the dialect of its provider", () => {
  it.each(MODELS)("is taken by %s", (provider, models) => {
    for (const model of models) {
      for (const thought of ["much", "own", "little"] as const) {
        for (const json of [true, false]) {
          const body = chatRequest(provider, model, talk, { thought, json }) as Body;
          expect([model, thought, json, REFUSES[provider]?.(body) || "taken"]).toEqual([model, thought, json, "taken"]);
          expect(body).toMatchObject({ model, messages: talk, stream: true });
        }
      }
    }
  });

  it("leaves a thinking model room to think", () => {
    expect(chatRequest("openai", "gpt-5.6-luna", talk)).toMatchObject({ max_completion_tokens: 32_000 });
    expect(chatRequest("openai", "gpt-5.6-luna", talk, { most: 30, thought: "little" })).toMatchObject({ max_completion_tokens: 4_030, reasoning_effort: "low" });
    expect(chatRequest("openai", "gpt-4o", talk, { most: 30, thought: "little" })).toMatchObject({ max_completion_tokens: 30 });
  });

  it("is a plain one for a server of the person's own, which stops a model that repeats itself", () => {
    for (const provider of ["lmstudio", "openai-compat"]) {
      expect(chatRequest(provider, "qwen3.8", talk, { json: true, thought: "much" })).toEqual({ model: "qwen3.8", messages: talk, stream: true, max_tokens: 8192 });
    }
    expect(chatRequest("lmstudio", "muse", talk, { tools: AGENT_TOOLS })).toMatchObject({ tools: AGENT_TOOLS });
  });

  it("has another form for models that only answer at /responses", () => {
    expect(chatRequest("openai", "gpt-5.3-codex", talk, { thought: "much", json: true }, true)).toEqual({
      model: "gpt-5.3-codex", stream: true, store: false, max_output_tokens: 32_000, input: talk, reasoning: { effort: "medium", summary: "auto" }, text: { format: { type: "json_object" } },
    });
    // Nobody reads what it thinks about the name of a session.
    expect(chatRequest("openai", "gpt-5.3-codex", talk, { thought: "little", most: 30 }, true)).toEqual({
      model: "gpt-5.3-codex", stream: true, store: false, max_output_tokens: 4_030, input: talk, reasoning: { effort: "low" },
    });
  });

  it("knows who thinks and who sees", () => {
    const seen = (provider: string, models: string[]) => models.map((model) => [canThink(provider, model), canSee(provider, model)].map((is) => (is ? "x" : "-")).join(""));
    expect(seen("openai", ["gpt-6.2-astra", "gpt-5.6-luna", "o3-mini", "gpt-4.1", "gpt-4", "gpt-3.5-turbo"])).toEqual(["xx", "xx", "x-", "-x", "--", "--"]);
    expect(seen("gemini", ["gemini-4-neon", "gemini-flash-latest", "gemini-2.0-flash"])).toEqual(["xx", "xx", "-x"]);
    expect(seen("glm", ["glm-5.4", "glm-5.3-flash", "glm-5v-turbo", "glm-4.6v", "glm-5", "glm-4.5-air"])).toEqual(["xx", "xx", "xx", "xx", "x-", "x-"]);
    expect(seen("kimi", ["kimi-k3", "kimi-k2.6", "moonshot-v1-128k", "moonshot-v1-8k-vision-preview"])).toEqual(["xx", "xx", "--", "-x"]);
    expect(seen("deepseek", ["deepseek-v4-pro", "deepseek-flash", "deepseek-v4-flash"])).toEqual(["x-", "xx", "xx"]);
    expect(seen("openai-compat", ["gpt-5.6-luna"])).toEqual(["--"]);
  });
});

describe("what a server refuses", () => {
  beforeEach(forgetRefusals);
  const HAS: Body = {
    model: "m", max_tokens: 64_000, response_format: { type: "json_object" }, reasoning_effort: "low", thinking: { type: "adaptive" }, output_config: { effort: "low" },
    system: [{ type: "text", text: "Rules", cache_control: { type: "ephemeral" } }],
  };
  const without = (field: string): Body => Object.fromEntries(Object.entries(HAS).filter(([name]) => name !== field));
  const noLimit = without("max_tokens");

  it.each([
    ["Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", { ...noLimit, max_completion_tokens: 64_000 }],
    ["max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for claude-opus-4-1-20250805", { ...HAS, max_tokens: 32_000 }],
    ["max_tokens is too large: 64000. This model supports at most 16384 completion tokens, whereas you provided 64000.", { ...HAS, max_tokens: 16_384 }],
    ["max_tokens: Extra inputs are not permitted", noLimit],
    ["Json mode response is not supported when enable_thinking is true", without("response_format")],
    ["Unsupported value: 'reasoning_effort' does not support 'low' with this model. Supported values are: 'high'.", without("reasoning_effort")],
    ["thinking.type.adaptive is not supported for this model.", without("thinking")],
    ["This model does not support the effort parameter.", without("output_config")],
    ["system.0.cache_control: Extra inputs are not permitted", { ...HAS, system: [{ type: "text", text: "Rules" }] }],
  ])("is left out: %s", (complaint, expected) => {
    expect(relent("here:m", HAS, complaint)).toEqual(expected);
    expect(adjusted("here:m", HAS)).toEqual(expected);
    expect(adjusted("here:other", HAS)).toEqual(HAS);
  });

  it.each([
    "Your credit balance is too low to access the Anthropic API.",
    "prompt is too long: 215000 tokens > 200000 maximum",
    "This model's maximum context length is 8192 tokens, but the messages have 12000 tokens.",
    "The model `m` does not exist",
  ])("is nobody's to change when it is about something else: %s", (complaint) => {
    expect(relent("here:m", HAS, complaint)).toBeNull();
    expect(adjusted("here:m", HAS)).toEqual(HAS);
  });

  it("ends, however much a server refuses", () => {
    let body: Body | null = HAS;
    let count = 0;
    while (body && count < 50) {
      body = relent("here:m", body, "max_tokens response_format reasoning_effort thinking effort cache_control: not permitted");
      count++;
    }
    expect(body).toBeNull();
    expect(count).toBeLessThan(10);
    expect(adjusted("here:m", HAS)).toEqual({ model: "m", system: [{ type: "text", text: "Rules" }] });
  });
});
