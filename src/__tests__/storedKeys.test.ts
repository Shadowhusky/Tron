import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TronConfig } from "../types";

const storage = vi.hoisted(() => {
  const values = new Map<string, string>();
  const area = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  (globalThis as unknown as { localStorage: typeof area }).localStorage = area;
  return { values, area };
});

import { aiService } from "../services/ai";
import { forgetStoredKeys, withStoredKeys } from "../services/ai/storedKeys";

const put = (name: string, value: unknown) => storage.values.set(name, JSON.stringify(value));
const everything = () => [...storage.values.values()].join();
const config = (more: Partial<TronConfig>) => ({ hotkeys: {}, ...more }) as TronConfig;

beforeEach(() => storage.values.clear());
afterEach(() => vi.unstubAllGlobals());

describe("keys that an older version left in the page", () => {
  it("move to the settings when they are missing there", () => {
    put("tron_ai_config", { provider: "openai", model: "a", apiKey: "sk-openai" });
    put("tron_provider_configs", { anthropic: { model: "b", apiKey: "sk-anthropic" } });
    put("tron_layout_v1", { sessionConfigs: { one: { provider: "gemini", model: "c", apiKey: "sk-gemini" }, two: null } });
    const moved = withStoredKeys(config({ ai: { provider: "openai", model: "a" }, providerConfigs: { openai: { model: "a" } } }));
    expect(moved.ai?.apiKey).toBe("sk-openai");
    expect(moved.providerConfigs).toMatchObject({
      openai: { model: "a", apiKey: "sk-openai" },
      anthropic: { model: "b", apiKey: "sk-anthropic" },
      gemini: { model: "c", apiKey: "sk-gemini" },
    });
  });

  it("never replace a key that is saved, and never follow a server to another address", () => {
    put("tron_provider_configs", { openai: { apiKey: "old" }, "openai-compat": { baseUrl: "https://a.example/v1", apiKey: "key-for-a" } });
    const own = config({ providerConfigs: { openai: { apiKey: "new" }, "openai-compat": { baseUrl: "https://b.example/v1" } } });
    expect(withStoredKeys(own)).toBe(own);
  });

  it("are gone from the page afterwards, and nothing else is", () => {
    put("tron_ai_config", { provider: "openai", model: "a", apiKey: "sk-1" });
    put("tron_provider_configs", { openai: { apiKey: "sk-1" } });
    put("tron_layout_v1", { tabs: ["t"], sessionConfigs: { one: { provider: "openai", apiKey: "sk-1" } } });
    forgetStoredKeys();
    expect(everything()).not.toContain("sk-1");
    expect(JSON.parse(storage.values.get("tron_ai_config")!)).toEqual({ provider: "openai", model: "a" });
    expect(JSON.parse(storage.values.get("tron_layout_v1")!)).toEqual({ tabs: ["t"], sessionConfigs: { one: { provider: "openai" } } });
    const before = everything();
    forgetStoredKeys();
    expect(everything()).toBe(before);
  });

  it("do not stop anything when the storage is damaged", () => {
    storage.values.set("tron_ai_config", "{ half");
    storage.values.set("tron_layout_v1", '{"apiKey"');
    const own = config({});
    expect(withStoredKeys(own)).toBe(own);
    expect(() => forgetStoredKeys()).not.toThrow();
  });
});

describe("the key a session asks with", () => {
  const asked = async (session: object) => {
    const calls: string[] = [];
    vi.stubGlobal("window", { dispatchEvent: () => {} });
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      calls.push(String(new Headers(init.headers).get("authorization")));
      return new Response(JSON.stringify({ choices: [{ message: { content: "A name" } }] }), { headers: { "content-type": "application/json" } });
    });
    await aiService.generateTabName("some text about a project", session as never).catch(() => {});
    return calls[0];
  };

  it("is the one of its provider", async () => {
    aiService.saveConfig({ provider: "openai", model: "a", apiKey: "sk-openai" });
    aiService.saveProviders({ deepseek: { apiKey: "sk-deepseek" } });
    expect(everything()).not.toContain("sk-");
    expect(await asked({ provider: "openai", model: "a" })).toBe("Bearer sk-openai");
    expect(await asked({ provider: "deepseek", model: "b" })).toBe("Bearer sk-deepseek");
  });

  it("does not go to another address", async () => {
    aiService.saveConfig({ provider: "openai-compat", model: "a", baseUrl: "https://a.example/v1", apiKey: "key-for-a" });
    aiService.saveProviders({});
    expect(await asked({ provider: "openai-compat", model: "a", baseUrl: "https://a.example/v1" })).toBe("Bearer key-for-a");
    expect(await asked({ provider: "openai-compat", model: "a", baseUrl: "https://b.example/v1" })).toBe("null");
  });
});
