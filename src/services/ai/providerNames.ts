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

/** The models of Claude Code and Codex are plain words, and the default one is only called that. */
export const presetName = (model: string) =>
  model === "default" ? "Default model" : /^[a-z]+$/.test(model) ? model[0].toUpperCase() + model.slice(1) : model;
