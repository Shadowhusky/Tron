import type { AIConfig, AIProvider, TronConfig } from "../../types";
import { isCliAgentProvider } from "./cliAgent/providers";
import { getCloudProvider, providerUsesBaseUrl } from "./index";

export const localAddresses: Partial<Record<AIProvider, string>> = {
  ollama: "http://localhost:11434",
  lmstudio: "http://127.0.0.1:1234",
};

/** Servers at home or in an office answer on plain HTTP. */
const PRIVATE_HOST =
  /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[::1\]|[\w-]+(\.local)?([:/]|$))/i;

export function normalizeEndpoint(provider: AIProvider, raw: string) {
  let url = raw.trim().replace(/\/+$/, "");
  if (!url) return "";
  if (!/^[a-z]+:\/\//i.test(url))
    url = (PRIVATE_HOST.test(url) ? "http://" : "https://") + url;
  if (provider === "ollama") return url.replace(/\/api(?:\/(chat|tags))?$/, "");
  if (provider === "lmstudio")
    return url.replace(
      /\/(?:api\/)?v1(?:\/(?:models|chat\/completions))?$/,
      "",
    );
  if (provider === "anthropic-compat")
    return url.replace(/\/v1(?:\/(?:models|messages))?$/, "");
  return url.replace(/\/(chat\/completions|models)$/, "");
}

export function normalizeProvider(draft: AIConfig): AIConfig {
  const { provider } = draft;
  return {
    ...draft,
    model: draft.model.trim(),
    apiKey: isCliAgentProvider(provider)
      ? undefined
      : draft.apiKey?.trim() || undefined,
    baseUrl: providerUsesBaseUrl(provider)
      ? normalizeEndpoint(
          provider,
          draft.baseUrl ?? localAddresses[provider] ?? "",
        )
      : undefined,
    cliMode: isCliAgentProvider(provider) ? draft.cliMode : undefined,
  };
}
export function providerIssue(draft: AIConfig, discovery = false) {
  const cfg = normalizeProvider(draft);
  if (providerUsesBaseUrl(cfg.provider)) {
    if (!cfg.baseUrl) return "Enter the address of the server.";
    try {
      const u = new URL(cfg.baseUrl);
      if (
        !["http:", "https:"].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash
      )
        throw new Error();
    } catch {
      return "Use an HTTP or HTTPS address without a name, a password or a question mark in it.";
    }
  } else if (!isCliAgentProvider(cfg.provider) && !cfg.apiKey)
    return "Enter the API key for this provider.";
  if (!discovery && !cfg.model) return "Choose a model first.";
  return "";
}

export function providerDraft(
  current: AIConfig,
  provider: AIProvider,
  cache: TronConfig["providerConfigs"],
): AIConfig {
  const saved = cache?.[provider];
  return {
    ...current,
    provider,
    model: saved?.model ?? firstModel(provider, []),
    apiKey: saved?.apiKey,
    baseUrl: saved?.baseUrl ?? localAddresses[provider],
    cliMode: saved?.cliMode,
  };
}

/** Not for conversation: embeddings, pictures, speech, and long-retired previews. */
const SPECIAL = /embed|rerank|image|tts|whisper|robotics|computer-use|omni|moonshot-v1|-pro-\d{4}/i;

/** The model to start with: a known good one the provider still has, else the first that can talk. */
export function firstModel(provider: AIProvider, models: string[]): string {
  if (isCliAgentProvider(provider)) return "default";
  const known = getCloudProvider(provider)?.defaultModels ?? [];
  const order = models.length ? [...known.filter((m) => models.includes(m)), ...models] : known;
  return order.find((m) => !SPECIAL.test(m)) ?? order[0] ?? "";
}

export function providerError(error: unknown, key?: string) {
  let msg = error instanceof Error ? error.message : "";
  if (key) msg = msg.replaceAll(key, "[redacted]");
  if (/401|unauthori[sz]ed|invalid.api.key/i.test(msg)) return "The key was refused. Check it and save it again.";
  if (/403|forbidden/i.test(msg)) return "This key may not use this model. Choose another model or another key.";
  if (/429/.test(msg)) return "Too many requests. Wait a moment, then try again.";
  if (/404|not found/i.test(msg)) return "This model was not found there. Choose another one.";
  if (/timed out|timeout/i.test(msg)) return "No reply in time. The model may still be loading. Try again in a moment.";
  if (/failed to fetch|502|network|connection refused/i.test(msg))
    return "Nothing answered. Check that it is running and that the address is right.";
  return (
    msg.replace(/(?:bearer\s+|sk-)[\w.-]+/gi, "[redacted]").slice(0, 140) || "It gave no answer. Try another model."
  );
}
