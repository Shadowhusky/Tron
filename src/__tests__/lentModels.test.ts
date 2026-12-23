import { describe, expect, it } from "vitest";
import { HOMES, keyFor, lentModels, wantedIn, withLent, withoutLent } from "../../shared/lent.cjs";
import { getCloudProviderList } from "../services/ai";

const settings = {
  theme: "dark",
  ai: { provider: "deepseek", model: "deepseek-flash", apiKey: "sk-deep", contextWindow: 9 },
  providerConfigs: {
    deepseek: { model: "deepseek-flash", apiKey: "sk-deep" },
    "openai-compat": { model: "mine", apiKey: "sk-home", baseUrl: "http://10.0.0.5:8080/v1" },
    ollama: { model: "qwen3", baseUrl: "http://localhost:11434" },
  },
};
const lent = lentModels(settings);

describe("the models that the app lends", () => {
  it("are told without a key", () => {
    expect(lent.ai).toEqual({ provider: "deepseek", model: "deepseek-flash", apiKey: "lent:deepseek", contextWindow: 9 });
    expect(lent.providerConfigs.ollama).toEqual({ model: "qwen3", baseUrl: "http://localhost:11434", lent: true });
    expect(JSON.stringify(lent)).not.toContain("sk-");
    expect(JSON.stringify(lent)).not.toContain("dark");
    expect(lentModels(null)).toEqual({ ai: undefined, providerConfigs: {} });
    // A model that is in use counts as set up, also when older settings have it only there.
    expect(lentModels({ ai: { provider: "claude-code", model: "default" } }).providerConfigs["claude-code"].model).toBe("default");
  });

  it("have their key put in only on the way to where it belongs", () => {
    expect(wantedIn("Bearer lent:openai-compat")).toBe("openai-compat");
    expect(wantedIn("https://x/v1beta/models?key=lent:gemini")).toBe("gemini");
    expect(wantedIn("Bearer sk-own")).toBeUndefined();
    expect(keyFor(settings, "deepseek", "https://api.deepseek.com")).toBe("sk-deep");
    expect(keyFor(settings, "openai-compat", "http://10.0.0.5:8080")).toBe("sk-home");
    for (const elsewhere of ["https://example.com", "http://api.deepseek.com", "https://api.deepseek.com.example.com", "http://10.0.0.5:9", "null", ""]) {
      expect(keyFor(settings, "deepseek", elsewhere)).toBeNull();
      expect(keyFor(settings, "openai-compat", elsewhere)).toBeNull();
    }
    expect(keyFor(settings, "ollama", "http://localhost:11434")).toBeNull();
    expect(keyFor(settings, "constructor", "https://example.com")).toBeNull();
  });

  it("know the place of every provider", () => {
    for (const { id, info } of getCloudProviderList().filter(({ info }) => info.chatUrl.startsWith("https:"))) {
      const list = typeof info.modelsUrl === "function" ? info.modelsUrl("k") : info.modelsUrl;
      for (const address of [info.chatUrl, list ?? info.chatUrl]) expect(new URL(address).origin, id).toBe(HOMES[id]);
    }
  });
});

describe("a device", () => {
  it("that is new begins with them, and is set up", () => {
    expect(withLent(null, lent)).toEqual({ configured: true, tutorialCompleted: true, ...lent });
    expect(withLent(null, lentModels({}))).toBeNull();
  });

  it("follows the computer until somebody chooses on the device", () => {
    const seen = withLent({ theme: "light", ai: { provider: "ollama", model: "" } }, lent)!;
    expect(seen).toEqual({ theme: "light", ...lent });
    // Only its own things are kept, so another model on the computer is the one here too.
    const kept = withoutLent({ ...seen, theme: "dark" }, lent);
    expect(kept).toEqual({ theme: "dark", providerConfigs: {} });
    const later = lentModels({ ...settings, ai: { ...settings.ai, model: "deepseek-large" } });
    expect(withLent(kept, later)!.ai!.model).toBe("deepseek-large");
  });

  it("keeps what was chosen or typed on it", () => {
    const own = { ai: { provider: "deepseek", model: "deepseek-large", apiKey: "lent:deepseek" }, providerConfigs: { ...lent.providerConfigs, gemini: { model: "g", apiKey: "AIza-own" } } };
    const kept = withoutLent(own, lent);
    expect(kept).toEqual({ ai: own.ai, providerConfigs: { gemini: own.providerConfigs.gemini } });
    expect(withLent(kept, lent)).toEqual({ ai: own.ai, providerConfigs: own.providerConfigs });
  });

  it("lets go of a key that the computer has no longer", () => {
    const kept = { ai: { provider: "deepseek", model: "deepseek-large", apiKey: "lent:deepseek" }, providerConfigs: { deepseek: { model: "deepseek-large", apiKey: "lent:deepseek" } } };
    const now = lentModels({ ai: { provider: "ollama", model: "qwen3", baseUrl: "http://localhost:11434" } });
    expect(withLent(kept, now)).toEqual({ ai: now.ai, providerConfigs: now.providerConfigs });
  });
});
