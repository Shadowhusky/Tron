import { useEffect, useMemo, useRef, useState } from "react";
import { IPC } from "../../constants/ipc";
import { useAgent } from "../../contexts/AgentContext";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useAllConfiguredModels, useModelLessons } from "../../hooks/useModels";
import { useHandler } from "../../hooks/useHandler";
import { aiService, providerUsesBaseUrl } from "../../services/ai";
import { isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import type { AgentStep, AIConfig, AIModel } from "../../types";
import { contextCharsFor } from "../../utils/modelContext";
import { onSameComputer } from "../../utils/platform";
import { composeContext, describeThread, readTerminal, type TerminalText } from "./context";

const CHECK_EVERY = { here: 3_000, away: 15_000 };
const FULL = 90;
const SETTLE = 1000;
const EMPTY: TerminalText = { text: "", program: null, idle: true };

/** The settings a session needs to talk to a model. */
export function configFor(model: Pick<AIModel, "name" | "provider">, saved?: Record<string, Partial<AIConfig>>): Partial<AIConfig> {
  const common = aiService.getConfig();
  const own = saved?.[model.provider] ?? (model.provider === common.provider ? common : undefined);
  return {
    provider: model.provider,
    model: model.name,
    apiKey: own?.apiKey,
    baseUrl: providerUsesBaseUrl(model.provider) ? own?.baseUrl : undefined,
    cliMode: own?.cliMode,
  };
}

/** The history of a session, read again only after something was printed. It is large, so nothing is read before it is `wanted`. */
function useTerminalText(sessionId: string, wanted: boolean) {
  const [terminal, setTerminal] = useState(EMPTY);
  const changed = useRef(true);
  const read = useHandler(async () => {
    changed.current = false;
    const history = await window.electron?.ipcRenderer.invoke(IPC.TERMINAL_GET_HISTORY, sessionId).catch(() => null);
    if (typeof history === "string") setTerminal(readTerminal(history));
  });

  const look = useHandler(() => void (changed.current && read()));

  useEffect(
    () =>
      window.electron?.ipcRenderer.on(IPC.TERMINAL_INCOMING_DATA, (message: { id?: string }) => {
        if (message?.id === sessionId) changed.current = true;
      }),
    [sessionId],
  );
  useEffect(() => {
    if (!wanted) return;
    look();
    const timer = setInterval(look, onSameComputer() ? CHECK_EVERY.here : CHECK_EVERY.away);
    return () => clearInterval(timer);
  }, [look, wanted]);

  const forget = async () => {
    await window.electron?.ipcRenderer.invoke(IPC.TERMINAL_CLEAR_HISTORY, sessionId);
    setTerminal(EMPTY);
  };
  return { terminal, look, forget };
}

/** How much of the model's memory a session uses, for whoever `sees` it. It is summarised before it runs out. */
export function useSessionContext(sessionId: string, sees: boolean) {
  const { sessions, updateSession, updateSessionConfig } = useLayout();
  const { config } = useConfig();
  const { agentThread, setAgentThread, isAgentRunning } = useAgent(sessionId);
  const { data: models } = useAllConfiguredModels();
  useModelLessons();

  const session = sessions.get(sessionId);
  const own = session?.aiConfig;
  const { model, provider, contextWindow } = aiService.configOf(own);
  const summary = session?.contextSummary;
  // Claude Code and Codex keep their own memory and never see this text. That of a session of the app is looked after there.
  const inApp = !!session?.inApp;
  const managed = inApp || isCliAgentProvider(provider);
  const room = contextCharsFor(model, contextWindow || aiService.getConfig().contextWindow);

  // Only when nothing was chosen yet. A chosen model can be away for a moment while its provider starts.
  useEffect(() => {
    if (inApp || model?.trim() || !models?.length) return;
    const saved = config.providerConfigs ?? {};
    const pick = models.find((m) => saved[m.provider]?.model === m.name) ?? models[0];
    updateSessionConfig(sessionId, configFor(pick, saved));
  }, [config.providerConfigs, inApp, model, models, sessionId, updateSessionConfig]);

  // Nothing is spent on a model before the first request since the app started.
  const [before] = useState(agentThread.length);
  const isAsked = agentThread.length > before;
  const { terminal, look, forget } = useTerminalText(sessionId, !managed && (sees || isAsked));
  const thread = useMemo(() => describeThread(agentThread), [agentThread]);
  const text = useMemo(
    () => composeContext(session?.cwd || "~/", terminal.text, thread, summary),
    [session?.cwd, terminal.text, thread, summary],
  );
  const percent = Math.min(100, Math.round((text.length / room) * 100));

  const [summarising, setSummarising] = useState(false);
  const summarise = useHandler(async () => {
    setSummarising(true);
    try {
      const short = await aiService.summarizeContext(text.slice(-10000), own);
      updateSession(sessionId, { contextSummary: short, contextSummarySourceLength: 0 });
      await forget();
      return Math.round((short.length / room) * 100);
    } finally {
      setSummarising(false);
    }
  });

  const finish = (step: AgentStep) => setAgentThread((was) => [...was.filter((s) => s.step !== "summarizing"), step]);
  const summariseAlone = useHandler(async () => {
    setAgentThread((was) => [...was, { step: "summarizing", output: "Summarizing context..." }]);
    try {
      finish({ step: "summarized", output: `Context auto-summarized to ${await summarise()}%` });
    } catch (e) {
      failedAt.current = text.length;
      finish({ step: "error", output: `Auto-summarize failed: ${(e as Error).message || "unknown error"}` });
    }
  });

  const failedAt = useRef(0);
  const due = percent >= FULL && !managed && !terminal.program && terminal.idle && !isAgentRunning && !summarising && isAsked;
  useEffect(() => {
    // After a failure it waits until there is clearly more to summarise.
    if (!due || text.length < failedAt.current * 1.1) return;
    const timer = setTimeout(summariseAlone, SETTLE);
    return () => clearTimeout(timer);
  }, [due, text.length, summariseAlone]);

  return { percent, text, managed, summarising, summarise, look };
}
