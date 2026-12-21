import { providerUsesBaseUrl } from "../../services/ai";
import { isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import type { CliDetection } from "../../services/ai/cliAgent/runner";
import type { ProviderCheck } from "../../services/ai/providerCheck";
import { firstModel, localAddresses } from "../../services/ai/providerSetup";
import { getHostName, isSshOnly } from "../../services/mode";
import type { AIConfig, AIProvider } from "../../types";
import { isMacOS, isWindows } from "../../utils/platform";

export const PROVIDER_NAMES: Record<AIProvider, string> = {
  "claude-code": "Claude Code",
  "codex-cli": "Codex",
  ollama: "Ollama",
  openai: "OpenAI",
  anthropic: "Anthropic",
  lmstudio: "LM Studio",
  gemini: "Gemini",
  deepseek: "DeepSeek",
  kimi: "Kimi",
  qwen: "Qwen",
  glm: "GLM",
  minimax: "MiniMax",
  "openai-compat": "OpenAI-compatible server",
  "anthropic-compat": "Anthropic-compatible server",
};

/** Where each one hands out its keys. */
export const KEY_PAGES: Partial<Record<AIProvider, string>> = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  gemini: "https://aistudio.google.com/apikey",
  deepseek: "https://platform.deepseek.com/api_keys",
  kimi: "https://platform.moonshot.ai/console/api-keys",
  qwen: "https://modelstudio.console.alibabacloud.com/",
  glm: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
  minimax: "https://platform.minimax.io/user-center/basic-information/interface-key",
};

/** The ones most people look for. The others wait behind one row until they are set up. */
export const COMMON: AIProvider[] = ["claude-code", "codex-cli", "ollama", "openai", "anthropic", "lmstudio"];

/** Claude Code and Codex work on the host's own files, which an SSH-only host keeps closed. */
export const allProviders = () =>
  (Object.keys(PROVIDER_NAMES) as AIProvider[]).filter((id) => !(isSshOnly() && isCliAgentProvider(id)));

export type ProviderKind = "plan" | "local" | "cloud" | "server";
export const kindOf = (id: AIProvider): ProviderKind =>
  isCliAgentProvider(id) ? "plan" : localAddresses[id] ? "local" : providerUsesBaseUrl(id) ? "server" : "cloud";

/** The model that answers when a provider is chosen: the one it had, unless that is gone. */
export const startingModel = ({ provider, model }: AIConfig, listed: string[]) =>
  model && (kindOf(provider) !== "local" || listed.includes(model)) ? model : firstModel(provider, listed);

/** The computer Tron itself runs on, as it reads inside a sentence. */
export const hereName = () =>
  getHostName() || (isMacOS() ? "this Mac" : isWindows() ? "this PC" : "this computer");

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
function place(baseUrl = "") {
  try {
    const { host, hostname } = new URL(baseUrl);
    return LOOPBACK.test(hostname) ? `on ${hereName()}` : `at ${host}`;
  } catch {
    return "";
  }
}

const count = (n: number) => (n === 1 ? "1 model." : n ? `${n} models.` : "No models yet.");

export interface Standing {
  /** One true line about it. Empty while nothing is known yet. */
  text: string;
  /** It can be asked right now, as far as Tron could check. */
  ready: boolean;
}

export function planStanding(id: AIProvider, found: CliDetection | null | undefined, failed: boolean): Standing {
  if (failed) return { text: "Could not check", ready: false };
  if (found === undefined) return { text: "", ready: false };
  if (!found) return { text: "Not installed", ready: false };
  if (!found.loggedIn) return { text: "Not signed in", ready: false };
  if (/api/i.test(found.authMethod ?? "")) return { text: "Signed in with an API key.", ready: true };
  return { text: `Uses your ${id === "claude-code" ? "Claude" : "ChatGPT"} plan. Signed in.`, ready: true };
}

/** `check` is undefined until the first answer. */
export function standing(draft: AIConfig, check: ProviderCheck | undefined): Standing {
  const { provider, baseUrl, apiKey } = draft;
  const kind = kindOf(provider);
  if (kind === "cloud") {
    if (!apiKey) return { text: "Add a key", ready: false };
    if (check?.state === "refused") return { text: "The key was refused", ready: false };
    if (check?.state === "ready") return { text: `Key saved. ${count(check.models.length)}`, ready: true };
    if (check?.state === "unreachable") return { text: "Key saved. Could not reach it just now.", ready: true };
    if (check?.state === "failed") return { text: `Key saved. It answered with an error (${check.code}).`, ready: true };
    return { text: "Key saved.", ready: true };
  }
  if (!baseUrl) return { text: "Add an address", ready: false };
  switch (check?.state) {
    case undefined:
      return { text: "", ready: false };
    case "ready":
      return { text: `Running ${place(baseUrl)}. ${count(check.models.length)}`, ready: kind === "server" || check.models.length > 0 };
    case "unlisted":
      return { text: `Running ${place(baseUrl)}.`, ready: true };
    case "refused":
      return { text: apiKey ? "The key was refused" : "Asks for a key", ready: false };
    case "unreachable":
      return { text: kind === "local" ? "Not running" : `Nothing answers ${place(baseUrl)}`, ready: false };
    case "failed":
      return { text: `It answered with an error (${check.code})`, ready: false };
  }
}
