import type { Found, Part, PartOf, Past, Project, Wanted } from "../../shared/pastConversations.cjs";
import { IPC } from "../constants/ipc";

export type { Part, Past, Project };
export type Agent = Past["agent"];

/** Stands for a session where only a past conversation is read, see shared/pastConversations.cjs. */
export const PAST: typeof import("../../shared/pastConversations.cjs").PAST = "past";

const ask = (wanted: Wanted) => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_CONVERSATIONS, wanted);
const all = <T,>(found: unknown) => (Array.isArray(found) ? (found as T[]) : []);

/** The newest conversations with Claude Code and Codex on this computer that have all these words in their name or in a request. */
export const findConversations = (words: string) => ask({ words }).then(all<Past>);

/** The folders on this computer where somebody has talked with an agent, the last one first. */
export const findProjects = () => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_PROJECTS).then(all<Project>);

/** Looks for these words in everything that was said, and shows what is found each time there is more. Returns the way to stop. */
export function lookInside(words: string, show: (found: Past[], isAll: boolean, isFailed: boolean) => void) {
  let isOver = false;
  void (async () => {
    const all: Past[] = [];
    while (!isOver) {
      const more = await (ask({ words, have: all.length }) as Promise<Found>).catch(() => null);
      if (isOver) return;
      isOver = more?.isAll ?? true;
      all.push(...(more?.found ?? []));
      show([...all], isOver, !more);
    }
  })();
  return () => {
    if (!isOver) void ask({ words: "", have: 0 }).catch(() => {});
    isOver = true;
  };
}

/** A piece of one of them, without opening it. */
export const readPast = (about: PartOf): Promise<Part | null> => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_PAST_SAID, about).catch(() => null) as Promise<Part | null>;

export const PROGRAMS: Record<Agent, string> = { "Claude Code": "claude", Codex: "codex" };
const AGENTS = Object.keys(PROGRAMS) as Agent[];
const isIn = (folder: string, project: string) => folder === project || ["/", "\\"].some((sign) => folder.startsWith(project + sign));
/** Those that are installed. With a folder the one comes first that somebody used last in that project. */
export async function installedAgents(folder?: string): Promise<Agent[]> {
  const [last, ...there] = await Promise.all([
    folder ? findProjects().then((all) => all.find((one) => isIn(folder, one.folder))?.agents[0], () => undefined) : undefined,
    ...AGENTS.map((agent) => window.electron!.ipcRenderer.checkCommand(PROGRAMS[agent]).catch(() => false)),
  ]);
  return AGENTS.filter((_, at) => there[at]).sort((a, b) => Number(b === last) - Number(a === last));
}
/** What a new session is to begin with, see `lineOf` in shared/pastConversations.cjs. */
export const referenceTo = ({ agent, id, isElsewhere }: Past) => `conversation:${PROGRAMS[agent]}:${id}${isElsewhere ? ":copy" : ""}`;
export const referenceToAgent = (agent: Agent) => `agent:${PROGRAMS[agent]}`;
