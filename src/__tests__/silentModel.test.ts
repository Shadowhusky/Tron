import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiService } from "../services/ai/index";
import { FAR, NEAR, ProviderFailure, fetchModel, modelLines, patienceFor, spoken } from "../services/ai/agent/transport";
import { watchSilence } from "../services/ai/agent/silence";
import { readThread } from "../features/agent/threadModel";
import { readStep, sayDeed } from "../features/agent/stepText";
import type { AIConfig } from "../types";

afterEach(() => vi.useRealTimers());

/** A server that never sends its headers, and gives up only when it is told to. */
const unanswered = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));

describe("waiting for a model", () => {
  it("is longer for models that may be loading on this computer or network", () => {
    for (const url of ["http://localhost:11434", "http://127.0.0.1:1234", "http://192.168.1.20:1234", "http://10.0.0.5:8080", "http://172.20.1.1", "http://100.101.102.103:11434", "http://gpu-box:11434", "http://studio.local:1234", "http://[::1]:1234", "http://[fd12:3456::1]:8080"])
      expect(patienceFor(url), url).toBe(NEAR);
    for (const url of ["https://api.openai.com/v1", "https://openrouter.ai/api/v1", "http://172.32.0.1", "http://100.128.0.1", "https://8.8.8.8", "not a url"])
      expect(patienceFor(url), url).toBe(FAR);
  });

  it("gives up on a server that sends nothing, after the time that fits where it runs", async () => {
    vi.useFakeTimers();
    const far = fetchModel("https://api.example.com/v1/chat/completions", {}, unanswered).catch((e) => e);
    const near = fetchModel("http://127.0.0.1:1234/v1/chat/completions", {}, unanswered).catch((e) => e);
    let nearDone = false;
    void near.then(() => (nearDone = true));
    await vi.advanceTimersByTimeAsync(FAR);
    expect(await far).toMatchObject({ silence: "silent", waitedMs: FAR, message: "The model sent nothing for 90 seconds." });
    expect(nearDone).toBe(false);
    await vi.advanceTimersByTimeAsync(NEAR - FAR);
    expect(await near).toMatchObject({ silence: "silent", waitedMs: NEAR, message: "The model sent nothing for 5 minutes." });
  });

  it("tells a broken connection from a model that went quiet", async () => {
    const broken = new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("network error")) }));
    await expect(modelLines(broken).next()).rejects.toMatchObject({ silence: "broken" });
    await expect(modelLines(new Response(new ReadableStream({})), 10).next()).rejects.toMatchObject({ silence: "silent" });
  });

  it("says how long in words", () => {
    expect([spoken(90_000), spoken(300_000), spoken(60_000), spoken(1_000)]).toEqual(["90 seconds", "5 minutes", "1 minute", "1 second"]);
  });
});

describe("noticing silence", () => {
  it("tells after a while without a word, and takes it back when the model speaks", () => {
    vi.useFakeTimers();
    const told: string[] = [];
    const watch = watchSilence((since, answering) => told.push(`quiet ${since} ${answering}`), () => told.push("over"), 15_000);
    const start = Date.now();
    vi.advanceTimersByTime(14_999);
    expect(told).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(told).toEqual([`quiet ${start} false`]);
    vi.advanceTimersByTime(5_000);
    watch.heard();
    expect(told.at(-1)).toBe("over");
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(10_000);
      watch.heard();
    }
    expect(told).toHaveLength(2);
    const last = Date.now();
    vi.advanceTimersByTime(15_000);
    expect(told.at(-1)).toBe(`quiet ${last} true`);
    watch.stop();
    expect(told.at(-1)).toBe("over");
    vi.advanceTimersByTime(60_000);
    expect(told).toHaveLength(4);
  });

  it("shows what it waits for as the live row, with the time since the model last said something", () => {
    const thread = [
      { step: "separator", output: "what is in this folder", payload: { startedAt: 1 } },
      { step: "silent", output: "Waiting for qwen3, which may be loading", payload: { since: 5 } },
    ];
    const [section] = readThread(thread, { running: true, pending: null });
    expect(section.items).toHaveLength(1);
    expect(section.items[0]).toMatchObject({ kind: "step", state: "running", name: "Waiting for qwen3, which may be loading", since: 5 });
  });

  it("words a second try after silence", () => {
    const deed = readStep({ step: "failed", output: "qwen3 did not answer in 5 minutes — asking again (1/2)" });
    expect(sayDeed(deed, "done")).toMatchObject({ name: "qwen3 did not answer in 5 minutes, asking again" });
    expect(deed).toMatchObject({ outcome: "skipped", result: "1 of 2" });
  });
});

type OnToken = (token: string, thinking?: string) => void;
type Stubbable = {
  streamOpenAIChat: (provider: string, model: string, apiKey: string, messages: unknown[], onToken?: OnToken) => Promise<{ content: string; thinking: string }>;
  asksForWork: () => Promise<boolean>;
  arbitrateAgentLoop: () => Promise<{ stuck: boolean; suggestion: string }>;
};
const svc = aiService as unknown as Stubbable;
const NEAR_CFG: AIConfig = { provider: "lmstudio", model: "qwen3", baseUrl: "http://localhost:1234", maxAgentSteps: 20 };
const FAR_CFG: AIConfig = { provider: "openai-compat", model: "big", baseUrl: "https://models.example.com/v1", apiKey: "k", maxAgentSteps: 20 };
const ANSWER = JSON.stringify({ tool: "final_answer", content: "Two files." });

describe("runAgent with a model that goes silent", () => {
  const original = { ...svc };
  beforeEach(() => {
    svc.asksForWork = async () => false;
    svc.arbitrateAgentLoop = async () => ({ stuck: false, suggestion: "" });
  });
  afterEach(() => Object.assign(svc, original));

  async function run(replies: Array<(onToken?: OnToken) => Promise<string>>, cfg = NEAR_CFG) {
    let calls = 0;
    svc.streamOpenAIChat = async (_p, _m, _k, _messages, onToken) => {
      const content = await replies[Math.min(calls++, replies.length - 1)](onToken);
      return { content, thinking: "" };
    };
    const steps: Array<{ step: string; output: string; payload?: { since?: number } }> = [];
    const result = await aiService.runAgent(
      "what is in this folder", async () => "", () => {}, async () => "", (step, output, payload) => steps.push({ step, output, payload }), cfg,
      undefined, false, undefined, undefined, { rawUserTask: "what is in this folder" },
    );
    return { steps, result, calls: () => calls };
  }

  it("asks a model that never answered once more, then stops and says so", async () => {
    const { steps, result, calls } = await run([async () => { throw ProviderFailure.silent(NEAR); }]);
    expect(calls()).toBe(2);
    expect(steps.filter((s) => s.step === "failed").map((s) => s.output)).toEqual(["qwen3 did not answer in 5 minutes — asking again (1/2)"]);
    expect(steps.at(-1)).toMatchObject({ step: "error", output: "qwen3 did not answer in 5 minutes. If it is still loading, try again when it is ready." });
    expect(result.success).toBe(false);
  });

  it("does not talk about loading for a model elsewhere", async () => {
    const { steps } = await run([async () => { throw ProviderFailure.silent(FAR); }], FAR_CFG);
    expect(steps.at(-1)).toMatchObject({ step: "error", output: "big did not answer in 90 seconds." });
  });

  it("says when a model stopped in the middle of its answer", async () => {
    const { steps } = await run([async (onToken) => { onToken?.('{"tool":"final_'); throw ProviderFailure.silent(NEAR); }]);
    expect(steps.filter((s) => s.step === "failed").map((s) => s.output)).toEqual(["qwen3 stopped in the middle — asking again (1/2)"]);
    expect(steps.at(-1)).toMatchObject({ step: "error", output: "qwen3 stopped in the middle of its answer." });
  });

  it("goes on after a broken connection", async () => {
    const { steps, result } = await run([async () => { throw ProviderFailure.broken(); }, async () => ANSWER]);
    expect(steps.filter((s) => s.step === "failed").map((s) => s.output)).toEqual(["The connection to qwen3 broke — asking again (1/3)"]);
    expect(result).toMatchObject({ success: true, message: "Two files." });
  });

  it("tells the conversation while a model is quiet, and takes it back when it answers", async () => {
    vi.useFakeTimers();
    const done = run([async (onToken) => {
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      onToken?.(ANSWER);
      return ANSWER;
    }]);
    await vi.advanceTimersByTimeAsync(20_000);
    const { steps, result } = await done;
    const quiet = steps.filter((s) => s.step === "silent");
    expect(quiet.map((s) => s.output)).toEqual(["Waiting for qwen3, which may be loading", ""]);
    expect(steps.indexOf(quiet[1])).toBeLessThan(steps.findIndex((s) => s.step === "streaming_response"));
    expect(typeof quiet[0].payload?.since).toBe("number");
    expect(result).toMatchObject({ success: true, message: "Two files." });
  });
});
