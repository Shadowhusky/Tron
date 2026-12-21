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
