import { useEffect, useRef, useState } from "react";
import { aiService } from "../../services/ai";
import type { AIConfig } from "../../types";
import { stripAnsi } from "../../utils/contextCleaner";
import { readFoundCommand, type FoundCommand } from "./lookup";

const THINKS_ALOUD = /^\s*<(think|thinking|thought)>/i;

async function surroundings(sessionId: string) {
  const ipc = window.electron?.ipcRenderer;
  const [cwd, history] = await Promise.all([
    ipc?.getCwd(sessionId).catch(() => null),
    ipc?.getHistory(sessionId).catch(() => ""),
  ]);
  const lines = stripAnsi(history ?? "").split("\n").filter((line) => line.trim());
  return { cwd: cwd ?? undefined, terminalHistory: lines.slice(-15).join("\n").trim() || undefined };
}

/** Finds the command for what somebody described. Null when there is none, undefined when it was stopped. */
export function useLookup(sessionId: string, config: AIConfig | undefined) {
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const look = async (asked: string): Promise<FoundCommand | null | undefined> => {
    running.current?.abort();
    const mine = new AbortController();
    running.current = mine;
    setBusy(true);
    try {
      const answer = await aiService.generateCommand(asked, undefined, await surroundings(sessionId), config, mine.signal);
      const { provider, model } = config ?? aiService.getConfig();
      if (THINKS_ALOUD.test(answer) && provider && model) aiService.markModelAsThinking(provider, model);
      return mine.signal.aborted ? undefined : readFoundCommand(answer);
    } catch (e) {
      if (mine.signal.aborted) return undefined;
      throw e;
    } finally {
      if (running.current === mine) setBusy(false);
    }
  };
  const stop = () => {
    running.current?.abort();
    setBusy(false);
  };
  return { busy, look, stop };
}
