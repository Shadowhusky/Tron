import type { AIConfig, AIProvider, TronConfig } from "../../types";
import { isCliAgentProvider } from "./cliAgent/providers";
import { getCloudProvider, providerUsesBaseUrl } from "./index";

export const localAddresses: Partial<Record<AIProvider, string>> = {
  ollama: "http://localhost:11434",
  lmstudio: "http://127.0.0.1:1234",
};

export function normalizeEndpoint(provider: AIProvider, raw: string) {
  let url = raw.trim().replace(/\/+$/, "");
  if (!url) return "";
  if (!/^[a-z]+:\/\//i.test(url))
    url =
      (/^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(url)
        ? "http://"
        : "https://") + url;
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
    if (!cfg.baseUrl) return "Enter a server URL.";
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
      return "Use an HTTP or HTTPS server address without credentials, query or fragment.";
    }
  } else if (!isCliAgentProvider(cfg.provider) && !cfg.apiKey)
    return "Enter the API key for this provider.";
  if (!discovery && !cfg.model) return "Choose a model or type its exact ID.";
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
    model:
      saved?.model ??
      (isCliAgentProvider(provider)
        ? "default"
        : (getCloudProvider(provider)?.defaultModels[0] ?? "")),
    apiKey: saved?.apiKey,
    baseUrl: saved?.baseUrl ?? localAddresses[provider],
    cliMode: saved?.cliMode,
  };
}

export function providerError(error: unknown, key?: string) {
  let msg = error instanceof Error ? error.message : "";
  if (key) msg = msg.replaceAll(key, "[redacted]");
  if (/401|403|unauthori[sz]ed|invalid.api.key/i.test(msg))
    return "Access denied. Check your API key and model permissions.";
  if (/429/.test(msg)) return "Rate limit reached. Wait a moment and retry.";
  if (/404|not found/i.test(msg))
    return "Model or endpoint not found. Check the URL and model ID.";
  if (/timed out|timeout/i.test(msg))
    return "Timed out. Check the server or wait for the model to load.";
  if (/failed to fetch|502|network|connection refused/i.test(msg))
    return "Cannot reach the provider. Check the server address and connection.";
  return (
    msg.replace(/(?:bearer\s+|sk-)[\w.-]+/gi, "[redacted]").slice(0, 140) ||
    "No response. Check the model and provider."
  );
}
