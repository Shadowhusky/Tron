import type { Found, Part, PartOf, Past, Project, Wanted } from "../../shared/pastConversations.cjs";
import { IPC } from "../constants/ipc";

export type { Part, Past, Project };
export type Agent = Past["agent"];

/** Stands for a session where only a past conversation is read, see shared/pastConversations.cjs. */
export const PAST: typeof import("../../shared/pastConversations.cjs").PAST = "past";

const ask = (wanted: Wanted) => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_CONVERSATIONS, wanted);

/** The newest conversations with Claude Code and Codex on this computer that have all these words in their name or in a request. */
export const findConversations = (words: string): Promise<Past[]> => ask({ words }).then((found) => (Array.isArray(found) ? (found as Past[]) : []), () => []);

/** The folders on this computer where somebody has talked with an agent, the last one first. */
export const findProjects = (): Promise<Project[]> => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_PROJECTS).then((found: unknown) => (Array.isArray(found) ? (found as Project[]) : []), () => []);

/** Looks for these words in everything that was said, and shows what is found each time there is more. Returns the way to stop. */
export function lookInside(words: string, show: (found: Past[], isAll: boolean) => void) {
  let isOver = false;
  void (async () => {
    const all: Past[] = [];
    while (!isOver) {
      const { found, isAll } = await (ask({ words, have: all.length }) as Promise<Found>).catch((): Found => ({ found: [], isAll: true }));
      if (isOver) return;
      isOver = isAll;
      all.push(...found);
      show([...all], isAll);
    }
  })();
  return () => {
    if (!isOver) void ask({ words: "", have: 0 }).catch(() => {});
    isOver = true;
  };
}

/** A piece of one of them, without opening it. */
export const readPast = (about: PartOf): Promise<Part | null> => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_PAST_SAID, about).catch(() => null) as Promise<Part | null>;

const PROGRAMS: Record<Agent, string> = { "Claude Code": "claude", Codex: "codex" };
/** What a new session is to begin with, see `lineOf` in shared/pastConversations.cjs. */
export const referenceTo = ({ agent, id, isElsewhere }: Past) => `conversation:${PROGRAMS[agent]}:${id}${isElsewhere ? ":copy" : ""}`;
export const referenceToAgent = (agent: Agent) => `agent:${PROGRAMS[agent]}`;
