import { useEffect, useRef } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useInvalidateModels } from "../../hooks/useModels";
import { aiService, isProviderUsable } from "../../services/ai";
import { isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import { normalizeProvider, providerDraft } from "../../services/ai/providerSetup";
import type { AIConfig, AIProvider, TerminalSession, TronConfig } from "../../types";
import { isHere } from "../../utils/machines";

type Saved = NonNullable<TronConfig["providerConfigs"]>;
export type Connection = Partial<Pick<AIConfig, "model" | "apiKey" | "baseUrl" | "cliMode">>;
export type Limits = Partial<Pick<AIConfig, "contextWindow" | "maxAgentSteps" | "favoritedModels">>;

const NOT_A_TERMINAL = /^(settings|ssh-connect|browser-|editor-|pixel-agents)/;

const follows = (session: AIConfig | undefined, ai: AIConfig) =>
  !session || (session.provider === ai.provider && session.model === ai.model);

/** Claude Code and Codex work on files on this computer, so a session on another one cannot ask them. */
const canAsk = (session: TerminalSession, ai: AIConfig) =>
  !isCliAgentProvider(ai.provider) || isHere(session);

const entry = ({ model, apiKey, baseUrl, cliMode }: AIConfig) => ({ model, apiKey, baseUrl, cliMode });

function terminals(sessions: Map<string, TerminalSession>) {
  return [...sessions].filter(([id]) => !NOT_A_TERMINAL.test(id));
}

/**
 * The model new sessions start with, and what is saved for every provider.
 * The session on screen and those that use the same model follow each change. The others keep their own.
 */
export function useModelConfig() {
  const { config, updateConfig } = useConfig();
  const { sessions, activeSessionId, updateSessionConfig } = useLayout();
  const invalidateModels = useInvalidateModels();

  const ai = config.ai ?? aiService.getConfig();
  const saved = config.providerConfigs ?? {};
  const inUse = config.ai?.model && isProviderUsable(ai.provider, ai) ? ai.provider : null;

  // Checking a key takes seconds. What changed in the meantime must survive the write.
  const latest = useRef({ ai, saved, inUse, sessions, activeSessionId });
  useEffect(() => {
    latest.current = { ai, saved, inUse, sessions, activeSessionId };
  });

  const write = (
    next: AIConfig | null,
    providers: Saved,
    share: (ai: AIConfig, session: TerminalSession) => Partial<AIConfig> | null,
  ) => {
    const before = latest.current;
    if (next) aiService.saveConfig(next);
    updateConfig({ ...(next && { ai: next }), providerConfigs: providers });
    for (const [id, session] of terminals(before.sessions)) {
      const { aiConfig } = session;
      const follow = next && (id === before.activeSessionId || follows(aiConfig, before.ai)) && canAsk(session, next);
      const change = follow ? next : aiConfig && share(aiConfig, session);
      if (change) updateSessionConfig(id, change);
    }
    latest.current = { ...before, ai: next ?? before.ai, saved: providers };
    invalidateModels();
  };

  /** Changes what is saved for a provider. With `use` it also becomes the one Tron asks. */
  const save = (provider: AIProvider, change: Connection, use = false) => {
    const { ai, saved, inUse } = latest.current;
    const draft = normalizeProvider({ ...providerDraft(ai, provider, saved), ...change });
    const { apiKey, baseUrl, cliMode } = draft;
    write(use || provider === inUse ? draft : null, { ...saved, [provider]: entry(draft) }, (own) =>
      own.provider === provider ? { apiKey, baseUrl, cliMode } : null,
    );
  };

  /** Forgets a provider. If it was in use, the next one that is ready takes over. */
  const remove = (provider: AIProvider) => {
    const { ai, saved } = latest.current;
    const rest = Object.fromEntries(Object.entries(saved).filter(([id]) => id !== provider));
    const other = Object.keys(rest).find((id) => rest[id].model && isProviderUsable(id, rest[id])) as AIProvider | undefined;
    const next = ai.provider === provider ? normalizeProvider(providerDraft(ai, other ?? "ollama", rest)) : null;
    write(next, rest, (own) => (own.provider === provider ? (next ?? ai) : null));
  };

  const limit = (limits: Limits) => {
    const { ai, saved, inUse } = latest.current;
    write({ ...ai, ...limits, model: inUse ? ai.model : "" }, saved, () => limits);
  };

  const useEverywhere = () => {
    const { ai, saved } = latest.current;
    write(ai, saved, (_, session) => (canAsk(session, ai) ? ai : null));
  };

  return {
    ai,
    inUse,
    draftOf: (provider: AIProvider) => normalizeProvider(providerDraft(ai, provider, saved)),
    isSaved: (provider: AIProvider) => provider in saved,
    /** Set up on the computer, and used from here. */
    isLent: (provider: AIProvider) => !!saved[provider]?.lent,
    /** Open sessions somebody gave another model. */
    others: terminals(sessions).filter(([, session]) => !follows(session.aiConfig, ai) && canAsk(session, ai)).length,
    save,
    remove,
    limit,
    useEverywhere,
  };
}

export type ModelConfig = ReturnType<typeof useModelConfig>;
