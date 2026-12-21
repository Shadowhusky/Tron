import { useEffect, useRef, useState } from "react";
import { aiService } from "../../services/ai";
import type { Block } from "../../services/blocks";
import type { AIConfig } from "../../types";
import { stripAnsi } from "../../utils/contextCleaner";
import { commandSnapshot } from "../agent/assistant";
import { readFixedCommand, readFoundCommand, type FoundCommand } from "./lookup";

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

type Found = Promise<FoundCommand | null | undefined>;

/** Finds the command for what somebody described or for one that failed. Null when there is none, undefined when it was stopped. */
export function useLookup(sessionId: string, config: AIConfig | undefined) {
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const run = async (ask: (signal: AbortSignal) => Promise<string>, read: (answer: string) => FoundCommand | null): Found => {
    running.current?.abort();
    const mine = new AbortController();
    running.current = mine;
    setBusy(true);
    try {
      const answer = await ask(mine.signal);
      const { provider, model } = config ?? aiService.getConfig();
      if (THINKS_ALOUD.test(answer) && provider && model) aiService.markModelAsThinking(provider, model);
      return mine.signal.aborted ? undefined : read(answer);
    } catch (e) {
      if (mine.signal.aborted) return undefined;
      throw e;
    } finally {
      if (running.current === mine) setBusy(false);
    }
  };
  const look = (asked: string): Found =>
    run(async (signal) => aiService.generateCommand(asked, undefined, await surroundings(sessionId), config, signal), readFoundCommand);
  const fix = (failed: Block): Found =>
    run(
      (signal) => aiService.generateCommand(commandSnapshot(failed)?.text ?? failed.command, undefined, { cwd: failed.cwd }, config, signal, { failed: true }),
      (answer) => readFixedCommand(answer, failed.command),
    );
  const stop = () => {
    running.current?.abort();
    setBusy(false);
  };
  return { busy, look, fix, stop };
}
