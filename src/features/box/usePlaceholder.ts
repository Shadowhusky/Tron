import { useEffect, useState, useSyncExternalStore } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import { aiService } from "../../services/ai";
import { getBlocks, subscribeBlocks, type Block } from "../../services/blocks";
import type { AIConfig } from "../../types";
import { stripAnsi } from "../../utils/contextCleaner";
import { isFailure } from "../../utils/commandMarks";
import { commandSnapshot, type Attachment } from "../agent/assistant";
import type { Act } from "./keyState";

const SETTLE = 500;
const LONGEST_NAME = 32;

const FIXED: Record<Act, string> = {
  run: "Type a command",
  agent: "Say what you want done",
  ask: "Ask anything, nothing will be changed",
  plan: "Say what to plan",
  suggest: "Say what the command should do",
};

interface Offer {
  text: string;
  attachment?: Attachment | null;
}

interface Situation {
  sessionId: string;
  config: AIConfig | undefined;
  choice: Act | null;
  empty: boolean;
  active: boolean;
  working: boolean;
  replying: boolean;
}

/** The command that ran last. None while one is running. */
function lastBlock(sessionId: string): Block | undefined {
  const last = getBlocks(sessionId).at(-1);
  return last?.open ? undefined : last;
}

function useLastBlock(sessionId: string) {
  return useSyncExternalStore(
    (changed) => subscribeBlocks((id) => id === sessionId && changed()),
    () => lastBlock(sessionId),
  );
}

/** What the empty box says. An offer can be taken with Tab. */
export function usePlaceholder({ sessionId, config, choice, empty, active, working, replying }: Situation): { text: string; offer: Offer | null } {
  const { aiBehavior } = useConfig();
  const block = useLastBlock(sessionId);
  const [idea, setIdea] = useState<{ after?: string; text: string } | null>(null);
  const failed = block && isFailure(block.exitCode) ? block : null;
  const free = empty && active && !working && !replying && !choice;

  useEffect(() => {
    if (!aiBehavior.ghostText || !free || failed || !block) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const history = stripAnsi((await window.electron?.ipcRenderer?.getHistory(sessionId)) ?? "").trim();
        if (history.length < 10 || stop.signal.aborted) return;
        const text = await aiService.generatePlaceholder(history, undefined, config, stop.signal);
        if (text?.trim() && !stop.signal.aborted) setIdea({ after: block.id, text: text.trim() });
      } catch { /* the plain words stay */ }
    }, SETTLE);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [aiBehavior.ghostText, block, config, failed, free, sessionId]);

  if (replying) return { text: "Type your answer", offer: null };
  if (working) return { text: "Add something for when it’s done", offer: null };
  if (choice) return { text: FIXED[choice], offer: null };
  if (failed) {
    const name = failed.command.trim().split("\n")[0];
    const text = `Find out why ${name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME).trim()}…` : name} failed`;
    return { text, offer: { text, attachment: commandSnapshot(failed) } };
  }
  if (idea && idea.after === block?.id) return { text: idea.text, offer: { text: idea.text } };
  return { text: "Type a command, or say what you want", offer: null };
}
