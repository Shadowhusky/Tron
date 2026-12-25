import type { Past } from "../../shared/pastConversations.cjs";
import { IPC } from "../constants/ipc";

export type { Past };

/** The newest conversations with Claude Code and Codex on this computer that have all these words. */
export const findConversations = (words: string): Promise<Past[]> =>
  window.electron!.ipcRenderer.invoke(IPC.TERMINAL_CONVERSATIONS, { words }).then((found) => (Array.isArray(found) ? (found as Past[]) : []), () => []);

/** What a new session is to begin with, see `lineOf` in shared/pastConversations.cjs. */
export const referenceTo = ({ agent, id, isElsewhere }: Past) => `conversation:${agent === "Codex" ? "codex" : "claude"}:${id}${isElsewhere ? ":copy" : ""}`;
