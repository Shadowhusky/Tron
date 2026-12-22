import { describe, it, expect } from "vitest";
import {
  DEFAULT_CONTEXT_CHARS,
  canIncludeFullConversation,
  contextCharsFor,
  conversationBudgetChars,
  inferContextTokens,
  rememberWindow,
  terminalBudgetChars,
  windowIn,
  windowNamed,
} from "../utils/modelContext";
import { endOf } from "../utils/contextCleaner";

describe("inferContextTokens", () => {
  it("recognises the big cloud models", () => {
    expect(inferContextTokens("claude-opus-5")).toBe(1_000_000);
    expect(inferContextTokens("claude-haiku-4-5")).toBe(200_000);
    expect(inferContextTokens("gpt-5")).toBe(128_000);
    expect(["deepseek-flash", "deepseek-v4-pro", "deepseek-r1:32b"].map(inferContextTokens)).toEqual([1_000_000, 1_000_000, 64_000]);
    expect(inferContextTokens("gemini-2.5-pro")).toBe(1_000_000);
  });

  it("recognises models people actually run locally", () => {
    expect(inferContextTokens("qwen/qwen3.8-27b")).toBe(32_768);
    expect(inferContextTokens("llama3.1:8b")).toBe(128_000);
    expect(inferContextTokens("mistral-nemo")).toBe(32_768);
  });

  it("prefers an explicit size in the model id over the table", () => {
    expect(inferContextTokens("some-model-8k")).toBe(8 * 1024);
    expect(inferContextTokens("qwen2.5-coder:32k")).toBe(32 * 1024);
  });

  it("returns null for anything it doesn't know", () => {
    expect(inferContextTokens("totally-made-up-model")).toBeNull();
    expect(inferContextTokens(undefined)).toBeNull();
    expect(inferContextTokens("")).toBeNull();
  });
});

describe("what a server says about its models", () => {
  it.each([
    ["Anthropic", { id: "claude-opus-5-5", max_input_tokens: 1_000_000, max_tokens: 128_000 }, 1_000_000],
    ["Gemini", { name: "models/gemini-3-pro", inputTokenLimit: 1_048_576, outputTokenLimit: 65_536 }, 1_048_576],
    ["Kimi and OpenRouter", { id: "kimi-k3", context_length: 262_144 }, 262_144],
    ["vLLM", { id: "qwen", max_model_len: 40_960 }, 40_960],
    ["llama.cpp", { id: "qwen", meta: { n_ctx: 8192, n_ctx_train: 262_144 } }, 8192],
    ["LM Studio, loaded", { key: "qwen", max_context_length: 262_144, loaded_instances: [{ id: "qwen", config: { context_length: 4096 } }] }, 4096],
    ["LM Studio, not loaded", { key: "qwen", max_context_length: 262_144, loaded_instances: [] }, undefined],
    ["OpenAI", { id: "gpt-5.6-luna", created: 1 }, undefined],
  ])("is found in the list of %s", (_, entry, tokens) => {
    expect(windowIn(entry as object)).toBe(tokens);
  });

  it("beats what the name suggests, but not what the person chose", () => {
    rememberWindow("mystery-128k", undefined);
    expect(inferContextTokens("mystery-128k")).toBe(128 * 1024);
    rememberWindow("mystery-128k", 4096);
    expect(inferContextTokens("mystery-128k")).toBe(4096);
    expect(contextCharsFor("mystery-128k", 50_000)).toBe(50_000);
  });
});

describe("contextCharsFor", () => {
  it("lets a user-set window win — they may be capping on purpose", () => {
    expect(contextCharsFor("claude-opus-5", 12_000)).toBe(12_000);
  });

  it("gives a big model far more room than the flat 16k default", () => {
    expect(contextCharsFor("claude-opus-5")).toBeGreaterThan(DEFAULT_CONTEXT_CHARS * 10);
  });

  it("keeps the conservative default for unknown models", () => {
    expect(contextCharsFor("mystery-model")).toBe(DEFAULT_CONTEXT_CHARS);
    expect(contextCharsFor(undefined)).toBe(DEFAULT_CONTEXT_CHARS);
  });

  it("does not shrink a small local model beyond its real window", () => {
    // qwen3 ≈ 32k tokens; must stay well above the old flat default.
    expect(contextCharsFor("qwen/qwen3.8-27b")).toBeGreaterThan(DEFAULT_CONTEXT_CHARS);
  });
});

describe("conversationBudgetChars", () => {
  it("gives the conversation a slice, never the whole window", () => {
    const total = 100_000;
    expect(conversationBudgetChars(total)).toBeLessThan(total / 2);
  });

  it("still allows something usable on a tiny window", () => {
    expect(conversationBudgetChars(4_000)).toBeGreaterThanOrEqual(1_200);
  });

  it("caps a million-token model so it can't paste an entire day of chat", () => {
    expect(conversationBudgetChars(3_500_000)).toBeLessThanOrEqual(60_000);
  });

  it("scales with the model — a big model carries more conversation", () => {
    expect(conversationBudgetChars(contextCharsFor("claude-opus-5")))
      .toBeGreaterThan(conversationBudgetChars(DEFAULT_CONTEXT_CHARS));
  });
});

describe("canIncludeFullConversation", () => {
  it("is true for a normal chat on a large model, false on a tiny one", () => {
    const chat = 20_000;
    expect(canIncludeFullConversation(chat, contextCharsFor("claude-opus-5"))).toBe(true);
    expect(canIncludeFullConversation(chat, DEFAULT_CONTEXT_CHARS)).toBe(false);
  });
});

describe("what the terminal printed", () => {
  it("goes along by its end, from the start of a line, as far as the model has room", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
    const sent = endOf(text, 4_000);
    expect(sent).toMatch(/^\[Earlier output is left out\]\nline \d+\n[^]*line 4999$/);
    expect(sent.length).toBeLessThan(4_100);
    expect(endOf("short", 4_000)).toBe("short");
    expect([16_000, 57_000, 3_500_000].map(terminalBudgetChars)).toEqual([4_000, 11_400, 40_000]);
  });
});

describe("a complaint about a conversation that is too long", () => {
  it.each([
    ["This model's maximum context length is 8192 tokens. However, you requested 9000 tokens.", 8192],
    ["prompt is too long: 215000 tokens > 200000 maximum", 200_000],
    ["Trying to keep the first 6000 tokens when context the overflows. However, the model is loaded with context length of only 4096 tokens", 4096],
    ["the prompt does not fit", undefined],
  ])("names the window: %s", (complaint, tokens) => {
    expect(windowNamed(complaint)).toBe(tokens);
  });
});
