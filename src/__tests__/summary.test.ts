import { afterEach, expect, it, vi } from "vitest";
import { aiService } from "../services/ai/index";
import type { AIConfig } from "../types";

afterEach(() => vi.unstubAllGlobals());

it("a session is summarised by its own model and nobody else sees its text", async () => {
  const asked: string[] = [];
  vi.stubGlobal("window", { location: { protocol: "file:" } });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push(`${new Headers(init?.headers).get("x-target-base") ?? ""} ${url} ${init?.body ?? ""}`);
    return new Response(JSON.stringify(url.endsWith("/api/chat") ? { message: { content: "short" }, done: true } : {}));
  });
  aiService.saveConfig({ provider: "openai", model: "gpt-5", apiKey: "sk-everybody" });
  const own: AIConfig = { provider: "ollama", model: "llama3", baseUrl: "http://localhost:11434" };
  expect(await aiService.summarizeContext("a secret from the terminal", own)).toBe("short");
  expect(asked.every((request) => request.startsWith(" http://localhost:11434/"))).toBe(true);
  expect(asked.filter((request) => request.includes("a secret"))).toEqual([expect.stringContaining("llama3")]);
});
