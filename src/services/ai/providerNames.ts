import type { AIProvider } from "../../types";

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

/** How a model is called on screen. */
export const shortName = ({ name, provider }: { name: string; provider: AIProvider }) =>
  provider === "claude-code" || provider === "codex-cli" ? presetName(name) : name.split("/").pop() || name;

const told = new Map<string, string>();

/** What Claude Code and Codex call their models themselves. */
export function rememberNames(models: { id: string; name: string }[]) {
  for (const { id, name } of models) told.set(id, name);
}

/** The models of Claude Code and Codex. Until they have said how they call one, a plain word gets a capital. */
export const presetName = (model: string) =>
  model === "default" ? "Default model" : told.get(model) ?? (/^[a-z]+$/.test(model) ? model[0].toUpperCase() + model.slice(1) : model);
