import { useRef } from "react";
import type { AgentCommand } from "../../../shared/agentCommands.cjs";
import { IPC } from "../../constants/ipc";
import { STORAGE_KEYS } from "../../constants/storage";
import { memory } from "../../services/memory";
import { askedFor, commandsFor, filesFor, isAnsweredOnScreen } from "./agentWords";
import type { Suggestion } from "./suggest";

const REMEMBERED = 30;
const usedLast = (): string[] => {
  try {
    const names = JSON.parse(memory.get(STORAGE_KEYS.AGENT_COMMANDS) ?? "[]");
    return Array.isArray(names) ? names : [];
  } catch {
    return [];
  }
};

/** What the agent in the terminal knows by its name: offered while that is typed. For Tron's own (`isOwn`) these are only files, and the sign goes. */
export function useAgentWords(sessionId: string, offer: (items: Suggestion[]) => void) {
  /** Read anew whenever somebody begins to type one. */
  const commands = useRef<Promise<AgentCommand[]> | null>(null);
  const turn = useRef(0);
  const ask = async <T,>(wanted?: string): Promise<T[]> =>
    ((await window.electron?.ipcRenderer?.invoke(IPC.TERMINAL_AGENT_WORDS, { sessionId, wanted }).catch(() => null)) as T[] | null) ?? [];

  return {
    typed: async (text: string, caret: number, isOwn = false) => {
      const mine = ++turn.current;
      const asked = askedFor(text, caret);
      if (asked?.kind !== "command") commands.current = null;
      if (!asked) return offer([]);
      const found = asked.kind === "file" ? filesFor(text, asked, await ask<string>(asked.wanted), isOwn ? "" : "@") : commandsFor(text, asked, await (commands.current ??= ask<AgentCommand>()), usedLast());
      if (mine === turn.current) offer(found);
    },
    forget: () => void turn.current++,
    /** Something was sent. True when the answer comes in the terminal alone. */
    sent: async (text: string) => {
      const name = /^\s*([/$][^\s/]+)(?:\s|$)/.exec(text)?.[1];
      if (!name) return false;
      const known = await (commands.current ?? ask<AgentCommand>());
      commands.current = null;
      if (!known.length) return false;
      if (known.some((one) => one.name === name)) memory.set(STORAGE_KEYS.AGENT_COMMANDS, JSON.stringify([name, ...usedLast().filter((one) => one !== name)].slice(0, REMEMBERED)));
      return isAnsweredOnScreen(name, known);
    },
  };
}
