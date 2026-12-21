import { createContext, useContext } from "react";
import type { AssistantMode, Attachment } from "./assistant";

export interface ThreadActions {
  sessionId: string;
  put: (text: string, opts?: { mode?: AssistantMode; attachment?: Attachment | null }) => void;
  ask: (prompt: string) => void;
  /** Keeps the view still while something in it opens. */
  hold: () => void;
}

export const ThreadContext = createContext<ThreadActions | null>(null);

export function useThread(): ThreadActions {
  const actions = useContext(ThreadContext);
  if (!actions) throw new Error("useThread needs an AgentThread around it");
  return actions;
}
