import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiService, getCloudProvider } from "../services/ai";
import { isStarred, withStar } from "../services/ai/favourites";
import { checkProvider } from "../services/ai/providerCheck";
import { shortName } from "../services/ai/providerNames";
import { inferContextTokens } from "../utils/modelContext";

const invoke = vi.fn();
beforeEach(() => {
  invoke.mockReset();
  vi.stubGlobal("window", Object.assign(globalThis.window ?? {}, { electron: { ipcRenderer: { invoke, on: vi.fn() } } }));
});
afterEach(() => vi.unstubAllGlobals());

describe("the models of Claude Code and Codex", () => {
  it("are the ones that the program has, by the names it gives them", async () => {
    invoke.mockResolvedValue([{ id: "gpt-9-sol", name: "GPT-9-Sol" }]);
    expect(await checkProvider({ provider: "codex-cli" })).toEqual({ state: "ready", models: ["default", "gpt-9-sol"] });
    expect(invoke).toHaveBeenCalledWith("cliAgent.models", "codex");
    expect(shortName({ provider: "codex-cli", name: "gpt-9-sol" })).toBe("GPT-9-Sol");
    expect((await aiService.getModels(undefined, "codex-cli")).map((m) => m.name)).toEqual(expect.arrayContaining(["default", "gpt-9-sol"]));
  });

  it("are the known ones while the program does not say", async () => {
    invoke.mockRejectedValue(new Error("Unknown channel"));
    expect(await checkProvider({ provider: "claude-code" })).toEqual({ state: "unlisted" });
    expect((await aiService.getModels(undefined, "claude-code")).map((m) => m.name)).toEqual(expect.arrayContaining(["default", "opus"]));
  });

  it("keep the plain name of the default one", async () => {
    invoke.mockResolvedValue([{ id: "default", name: "Default (recommended)" }]);
    await checkProvider({ provider: "claude-code" });
    expect(shortName({ provider: "claude-code", name: "default" })).toBe("Default model");
  });
});

describe("the lists of providers", () => {
  const listed = (provider: string, models: object[]) => getCloudProvider(provider)!.filterModels!(models);

  it("have only what one can talk to", () => {
    expect(listed("openai", ["gpt-9", "gpt-image-3", "omni-moderation-latest", "gpt-3.5-turbo-instruct", "o9", "whisper-1"].map((id) => ({ id })))).toEqual(["gpt-9", "o9"]);
    const gemini = (name: string, method = "generateContent") => ({ name: `models/${name}`, supportedGenerationMethods: [method] });
    expect(listed("gemini", [gemini("gemini-9-pro"), gemini("gemini-embedding-9", "embedContent"), gemini("gemini-9-flash-image"), gemini("gemini-9-flash-preview-tts"), { name: "models/gemini-8-pro" }])).toEqual(["gemini-9-pro", "gemini-8-pro"]);
  });

  it("are asked for in full", () => {
    const { modelsUrl } = getCloudProvider("gemini")!;
    expect((modelsUrl as (key: string) => string)("k")).toContain("pageSize=1000");
    expect(getCloudProvider("minimax")!.modelsUrl).toBeTruthy();
  });
});

describe("a starred model", () => {
  const sol = { provider: "codex-cli", name: "gpt-9-sol" } as const;
  const other = { provider: "openai", name: "gpt-9-sol" } as const;

  it("is not the one of the same name elsewhere", () => {
    const starred = withStar([], sol);
    expect(isStarred(starred, sol)).toBe(true);
    expect(isStarred(starred, other)).toBe(false);
    expect(withStar(starred, sol)).toEqual([]);
  });

  it("stays starred from before, and can be let go", () => {
    expect(isStarred(["llama3:8b"], { provider: "ollama", name: "llama3:8b" })).toBe(true);
    expect(withStar(["llama3:8b", "x"], { provider: "ollama", name: "llama3:8b" })).toEqual(["x"]);
  });
});

it("a new GPT has the room of the ones before it", () => {
  expect(inferContextTokens("gpt-6.3-astra")).toBe(inferContextTokens("gpt-5"));
});
