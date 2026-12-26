import { createContext, useContext } from "react";
import type { AssistantMode, Attachment } from "./assistant";
import type { Along } from "./threadModel";

export interface ThreadActions {
  sessionId: string;
  /** Its files are at the other end of an SSH connection. */
  isSsh: boolean;
  /** Who runs in the terminal and speaks here. Missing for Tron's own agent. */
  agent?: string;
  put: (text: string, opts?: { mode?: AssistantMode; attachment?: Attachment | null }) => void;
  ask: (prompt: string, along?: Along) => void;
  /** Missing where it stands beside the conversation. */
  showTerminal?: () => void;
  /** Keeps the view still while something in it opens. */
  hold: () => void;
  /** Thoughts show every word while they grow, not one sentence at a time. */
  wholeThoughts: boolean;
  setWholeThoughts: (on: boolean) => void;
}

export const ThreadContext = createContext<ThreadActions | null>(null);

export function useThread(): ThreadActions {
  const actions = useContext(ThreadContext);
  if (!actions) throw new Error("useThread needs an AgentThread around it");
  return actions;
}
