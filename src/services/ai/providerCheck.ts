import { IPC } from "../../constants/ipc";
import type { AIConfig, AIProvider } from "../../types";
import { isCliAgentProvider, type CliKind } from "./cliAgent/providers";
import { listCliModels, type CliDetection } from "./cliAgent/runner";
import { getCloudProvider, proxyFetch } from "./index";

export type Connection = Pick<AIConfig, "provider" | "baseUrl" | "apiKey">;

export type ProviderCheck =
  | { state: "ready"; models: string[] }
  /** It answered, but does not say which models it has. */
  | { state: "unlisted" }
  /** It wants a key, or does not accept this one. */
  | { state: "refused" }
  | { state: "unreachable" }
  | { state: "failed"; code: number };

const TIMEOUT_MS = 8000;

type Listed = Record<string, unknown> & { id?: string; name?: string; key?: string; type?: string };

const versioned = (url: string) => (/\/v1$/.test(url) ? url : `${url}/v1`);

function modelList({ provider, baseUrl = "", apiKey }: Connection): { url: string; headers: Record<string, string> } | null {
  const info = getCloudProvider(provider);
  const anthropic = provider === "anthropic-compat" || info?.authStyle === "anthropic";
  const headers: Record<string, string> = anthropic ? { "anthropic-version": "2023-06-01" } : {};
  if (apiKey && anthropic) headers["x-api-key"] = apiKey;
  else if (apiKey && provider !== "gemini") headers.Authorization = `Bearer ${apiKey}`;

  if (provider === "ollama") return { url: `${baseUrl}/api/tags`, headers };
  if (provider === "lmstudio") return { url: `${baseUrl}/api/v1/models`, headers };
  if (provider === "openai-compat" || provider === "anthropic-compat") return { url: `${versioned(baseUrl)}/models`, headers };
  if (!info?.modelsUrl) return null;
  return { url: typeof info.modelsUrl === "function" ? info.modelsUrl(apiKey ?? "") : info.modelsUrl, headers };
}

function names(provider: AIProvider, body: { models?: Listed[]; data?: Listed[] }): string[] {
  const listed = body.data ?? body.models ?? [];
  const usable = provider === "lmstudio" ? listed.filter((m) => !m.type || m.type === "llm") : listed;
  const found =
    getCloudProvider(provider)?.filterModels?.(usable) ??
    usable.map((m) => (provider === "ollama" ? m.name : (m.key ?? m.id ?? m.name)));
  return [...new Set(found.filter((name): name is string => typeof name === "string" && !!name.trim()))];
}

/** Asks a provider which models it has. Says why when it cannot, instead of an empty list. */
export async function checkProvider(connection: Connection, signal?: AbortSignal): Promise<ProviderCheck> {
  if (isCliAgentProvider(connection.provider)) {
    const models = await listCliModels(connection.provider);
    return models ? { state: "ready", models } : { state: "unlisted" };
  }
  const list = modelList(connection);
  if (!list) return { state: "unlisted" };
  const limit = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  try {
    response = await proxyFetch(list.url, {
      headers: list.headers,
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { state: "unreachable" };
  }
  if (response.ok) {
    const body = await response.json().catch(() => null);
    return body ? { state: "ready", models: names(connection.provider, body) } : { state: "unlisted" };
  }
  const { status } = response;
  // Gemini answers 400 to a key it does not know.
  if (status === 401 || (status === 400 && connection.provider === "gemini")) return { state: "refused" };
  if (status === 403 || status === 404 || status === 405) return { state: "unlisted" };
  // 502 is how the web server reports an address nothing answers on.
  if (status === 502) return { state: "unreachable" };
  return { state: "failed", code: status };
}

export type CliAgents = Record<CliKind, CliDetection | null>;

/** Looks for Claude Code and Codex. `again` also searches for ones installed since the app started. */
export async function findCliAgents(again = false): Promise<CliAgents> {
  const ipc = window.electron?.ipcRenderer;
  if (!ipc?.invoke) throw new Error("No connection to the host.");
  return ipc.invoke(IPC.CLI_AGENT_DETECT, again);
}
