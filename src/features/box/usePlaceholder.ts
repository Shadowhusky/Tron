import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import { aiService } from "../../services/ai";
import { getBlocks, subscribeBlocks, type Block } from "../../services/blocks";
import { readAwaitedLine, useAgentNames } from "../../services/programSays";
import type { AIConfig } from "../../types";
import { isFailure } from "../../utils/commandMarks";
import { stripAnsi } from "../../utils/contextCleaner";
import type { Wait } from "../terminal/waiting";
import { needsFixing } from "./fix";
import type { Act } from "./keyState";
import { useCurrentModel } from "./ModelMenu";
import { useFix } from "./useFix";

const SETTLE = 500;
const NEUTRAL = { text: "Type a command, or say what you want", offer: null };

const FIXED: Record<Act, string> = {
  run: "Type a command",
  agent: "Say what you want done",
  ask: "Ask anything, nothing will be changed",
  plan: "Say what to plan",
  suggest: "Say what the command should do",
  two: "Say what both should try",
};

/** Tab puts the words in the box, puts a command there to run, or asks the model for one. */
export type Offer = { does: "write" } | { does: "run"; question: string } | { does: "fix"; failed: Block };

/** The program that has the terminal. */
export interface Taken {
  name: string;
  /** What is typed goes to it now. */
  here: boolean;
  waits: Wait | null;
}

interface Situation {
  sessionId: string;
  config: AIConfig | undefined;
  choice: Act | null;
  empty: boolean;
  active: boolean;
  working: boolean;
  replying: boolean;
  looking: boolean;
  taken: Taken | null;
  /** The box is a field for a password. */
  hiding: boolean;
}

function aboutProgram({ name, here, waits }: Taken): string | null {
  if (here) return `What you type goes to ${name}`;
  if (waits === "secret") return `Only ${name} gets what you type here`;
  if (waits === "answer") return `Answer ${name}, or ask about it`;
  if (waits === "line") return `Type for ${name}, or ask about it`;
  return waits === "keys" ? `Say what you want. ${name[0].toUpperCase()}${name.slice(1)} is open` : null;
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
export function usePlaceholder({ sessionId, config, choice, empty, active, working, replying, looking, taken, hiding }: Situation): { text: string; offer: Offer | null } {
  const { aiBehavior } = useConfig();
  const { models, current, label } = useCurrentModel(sessionId);
  const block = useLastBlock(sessionId);
  const [idea, setIdea] = useState<{ after?: string; text: string } | null>(null);
  // What ran while the agent worked is the agent's, and what failed before that it has seen.
  const [seen, setSeen] = useState<string>();
  if (working && block && block.id !== seen) setSeen(block.id);
  const failed = useMemo(() => (block && block.id !== seen && needsFixing(block) ? block : null), [block, seen]);
  const fix = useFix(sessionId, failed);
  useAgentNames();
  const comesBack = readAwaitedLine(sessionId);
  const free = empty && active && !working && !replying && !choice;

  useEffect(() => {
    if (!aiBehavior.ghostText || !free || !block || isFailure(block.exitCode)) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const history = stripAnsi((await window.electron?.ipcRenderer?.getHistory(sessionId)) ?? "").trim();
        if (history.length < 10 || stop.signal.aborted) return;
        const text = await aiService.generatePlaceholder(history, config, stop.signal);
        if (text?.trim() && !stop.signal.aborted) setIdea({ after: block.id, text: text.trim() });
      } catch { /* the plain words stay */ }
    }, SETTLE);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [aiBehavior.ghostText, block, config, free, sessionId]);

  if (hiding && taken) return { text: aboutProgram(taken)!, offer: null };
  if (replying) return { text: "Type your answer", offer: null };
  if (working) return { text: "Add something for when it’s done", offer: null };
  if (choice) return { text: FIXED[choice], offer: null };
  const program = taken && aboutProgram(taken);
  if (program) return { text: program, offer: null };
  if (looking) return NEUTRAL;
  if (comesBack) return { text: comesBack, offer: { does: "run", question: `Go on with ${comesBack}?` } };
  if (failed && fix) return { text: fix, offer: { does: "run", question: `Did you mean ${fix}?` } };
  if (failed && fix === null && models.length && current.name) return { text: `Have ${label} fix it`, offer: { does: "fix", failed } };
  if (idea && idea.after === block?.id) return { text: idea.text, offer: { does: "write" } };
  return NEUTRAL;
}
