import { describe, expect, it } from "vitest";
import { claudeOf, claudeRequest, type Thought } from "../services/ai/claude";

const talk = [{ role: "system", content: "Rules" }, { role: "user", content: "Hi" }];
const ask = (model: string, thought: Thought, more = {}) => claudeRequest(model, talk, { thought, ...more });

describe("Claude's names", () => {
  it.each([
    ["claude-opus-5-5", "opus", 5.5, 1_000_000, 128_000],
    ["claude-fable-5-2", "fable", 5.2, 1_000_000, 128_000],
    ["claude-sonnet-5", "sonnet", 5, 1_000_000, 128_000],
    ["claude-opus-4-6", "opus", 4.6, 1_000_000, 128_000],
    ["anthropic/claude-sonnet-4.6", "sonnet", 4.6, 1_000_000, 128_000],
    ["us.anthropic.claude-haiku-4-5-20251001-v1:0", "haiku", 4.5, 200_000, 64_000],
    ["claude-opus-4-1-20250805", "opus", 4.1, 200_000, 32_000],
    ["claude-sonnet-4-20250514", "sonnet", 4, 200_000, 64_000],
    ["claude-3-7-sonnet-20250219", "sonnet", 3.7, 200_000, 64_000],
    ["claude-3-5-haiku-20241022", "haiku", 3.5, 200_000, 8_192],
    ["claude-3-opus-20240229", "opus", 3, 200_000, 4_096],
  ])("%s", (name, family, version, window, most) => {
    expect(claudeOf(name)).toEqual({ family, version, window, most });
  });

  it("are not those of others", () => {
    for (const name of ["", "glm-5", "MiniMax-M2.5", "deepseek-v4-pro", "claude", "my-claude-model"]) expect(claudeOf(name)).toBeNull();
  });
});

describe("a request to Claude", () => {
  // From the documentation: which models take which way of thinking. Everything else is refused with a 400.
  const TAKES: Record<string, (string | undefined)[]> = {
    "claude-fable-5-2": ["adaptive", undefined],
    "claude-opus-5-5": ["adaptive", undefined],
    "claude-opus-5": ["adaptive", "disabled", undefined],
    "claude-opus-4-8": ["adaptive", "disabled", undefined],
    "claude-opus-4-6": ["adaptive", "disabled", undefined],
    "claude-sonnet-5-5": ["adaptive", "between_tools", undefined],
    "claude-sonnet-5": ["adaptive", "disabled", undefined],
    "claude-haiku-5-5": ["adaptive", "disabled", undefined],
    "claude-haiku-4-5": ["enabled", undefined],
    "claude-opus-4-5-20251101": ["enabled", undefined],
  };
  const HAS_EFFORT = /-(4-[6-9]|5)/;

  it.each(Object.keys(TAKES))("asks %s to think only as it can", (model) => {
    for (const thought of ["much", "own", "little"] as const) {
      const { thinking, output_config, max_tokens } = ask(model, thought);
      expect(TAKES[model]).toContain(thinking?.type);
      if (output_config) expect(model).toMatch(HAS_EFFORT);
      if (thinking?.type === "between_tools") expect(Object.keys(thinking)).toEqual(["type"]);
      if (thinking?.budget_tokens) expect(thinking.budget_tokens).toBeLessThan(max_tokens);
      expect(max_tokens).toBeLessThanOrEqual(claudeOf(model)!.most);
    }
    expect(ask(model, "much").thinking).toBeDefined();
    expect(ask(model, "own")).not.toHaveProperty("thinking");
    expect(ask(model, "own")).not.toHaveProperty("output_config");
  });

  it("shows what it thinks, which newer ones leave out unless asked", () => {
    expect(ask("claude-opus-5-5", "much").thinking).toEqual({ type: "adaptive", display: "summarized" });
  });

  it("leaves room to think before a short answer", () => {
    expect(ask("claude-opus-5-5", "little", { most: 30 }).max_tokens).toBe(8_030);
    expect(ask("claude-haiku-4-5", "little", { most: 30 }).max_tokens).toBe(30);
    expect(ask("claude-3-5-haiku-20241022", "own").max_tokens).toBe(8_192);
    for (const model of ["claude-haiku-4-5", "MiniMax-M2.5"]) {
      const { thinking, max_tokens } = ask(model, "much", { most: 500 });
      expect(max_tokens).toBe(thinking!.budget_tokens! + 500);
    }
  });

  it("marks what comes again, so that it is read from the cache", () => {
    const loop = [...talk, { role: "assistant", content: "{}" }, { role: "user", content: "Output" }, { role: "user", content: "[STATE_REMINDER]" }];
    const request = claudeRequest("claude-opus-5-5", loop, { lasts: true, passing: 1 });
    const mark = { type: "ephemeral" };
    expect(request.system).toEqual([{ type: "text", text: "Rules", cache_control: mark }]);
    expect(request.messages).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "{}" },
      { role: "user", content: [{ type: "text", text: "Output", cache_control: mark }] },
      { role: "user", content: "[STATE_REMINDER]" },
    ]);
    expect(loop[3]).toEqual({ role: "user", content: "Output" });
  });

  it("marks the last part of a message with a picture", () => {
    const picture = { type: "image", source: {} };
    const { messages } = claudeRequest("claude-opus-5", [{ role: "user", content: [picture, { type: "text", text: "What is it?" }] }], { lasts: true });
    expect(messages[0].content).toEqual([picture, { type: "text", text: "What is it?", cache_control: { type: "ephemeral" } }]);
  });

  it("is a plain one for a model that is not Claude", () => {
    expect(claudeRequest("MiniMax-M2.5", talk, { thought: "little", most: 200, lasts: true })).toEqual({
      model: "MiniMax-M2.5", max_tokens: 200, system: "Rules", messages: [{ role: "user", content: "Hi" }],
    });
  });
});
