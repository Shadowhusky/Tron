/**
 * Claude Code / Codex as agent providers. They run the user's installed CLI,
 * which carries its own Pro/Max or ChatGPT plan login — no API key, no base URL.
 */
export type CliAgentProvider = "claude-code" | "codex-cli";
export type CliKind = "claude" | "codex";

export interface CliMode {
  id: string;
  label: string;
  hint: string;
}

export interface CliAgentProviderInfo {
  kind: CliKind;
  label: string;
  shortLabel: string;
  /** "default" = whatever the CLI is configured to use (no --model flag). */
  models: string[];
  modes: CliMode[];
  defaultMode: string;
  /** Where it can be installed from. */
  site: string;
  /** What to type to sign in. */
  signIn: string;
  installHint: string;
  loginHint: string;
}

export const CLI_AGENT_PROVIDERS: Record<CliAgentProvider, CliAgentProviderInfo> = {
  "claude-code": {
    kind: "claude",
    label: "Claude Code · Pro/Max plan",
    shortLabel: "Claude Code",
    models: ["default", "sonnet", "opus", "haiku"],
    modes: [
      { id: "default", label: "Ask before running commands", hint: "Also before it edits a file, unless Claude Code already allows it." },
      { id: "acceptEdits", label: "Edit files without asking", hint: "Commands still wait for your yes." },
      { id: "plan", label: "Only plan", hint: "It reads and proposes. Nothing changes." },
      { id: "auto", label: "Let it decide what to ask", hint: "Routine steps run. It asks about the rest." },
      { id: "bypassPermissions", label: "Never ask", hint: "Everything runs. Only for a machine you can throw away." },
    ],
    defaultMode: "default",
    site: "claude.com/claude-code",
    signIn: "claude",
    installHint: "Install Claude Code (claude.com/claude-code), then run `claude` once to sign in.",
    loginHint: "Run `claude` in a terminal and sign in with your Claude account.",
  },
  "codex-cli": {
    kind: "codex",
    label: "Codex · ChatGPT plan",
    shortLabel: "Codex",
    models: ["default"],
    modes: [
      { id: "read-only", label: "Only read files", hint: "It runs commands that change nothing." },
      { id: "workspace-write", label: "Edit files in the current folder", hint: "Without the network. In your home folder this means everything you have." },
      { id: "danger-full-access", label: "Do anything", hint: "Nothing holds it back. Only for a machine you can throw away." },
    ],
    defaultMode: "workspace-write",
    site: "github.com/openai/codex",
    signIn: "codex login",
    installHint: "Install the Codex CLI (github.com/openai/codex), then run `codex login`.",
    loginHint: "Run `codex login` in a terminal and sign in with ChatGPT.",
  },
};

export const CLI_AGENT_PROVIDER_IDS = Object.keys(CLI_AGENT_PROVIDERS) as CliAgentProvider[];

/** Both CLIs' models have ~200k-token windows. The presets ("sonnet",
 *  "default") name no size, so the context gauge would assume a tiny 16k. */
export const CLI_CONTEXT_TOKENS = 200_000;

export function isCliAgentProvider(provider: string | undefined | null): provider is CliAgentProvider {
  return !!provider && provider in CLI_AGENT_PROVIDERS;
}

/** The configured mode if it belongs to this provider, else its default. */
export function resolveCliMode(provider: CliAgentProvider, mode?: string): string {
  const info = CLI_AGENT_PROVIDERS[provider];
  return mode && info.modes.some((m) => m.id === mode) ? mode : info.defaultMode;
}
