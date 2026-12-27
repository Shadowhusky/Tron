import { IPC } from "../../constants/ipc";
import { useLayout } from "../../contexts/LayoutContext";
import { useHandler } from "../../hooks/useHandler";
import { PROGRAMS } from "../../services/pastConversations";
import type { Told } from "../../services/tellSession";
import type { Attempt } from "../../types";
import { newId } from "../../utils/id";
import { ask } from "../changes/ask";
import { sayCopyError } from "../changes/copies";
import { noteMaking } from "./tries";

type Along = Omit<Told, "text">;
const AGENTS: Attempt["agent"][] = ["Claude Code", "Codex"];
const LONGEST_NAME = 60;

/** What goes to both with the request. After a restart they get the words alone. */
const along = new Map<string, Along>();
export const alongWith = (id: string): Along => along.get(id) ?? { attachment: null, images: [] };
export const forgetAlong = (id: string) => void along.delete(id);

const ipc = () => window.electron!.ipcRenderer;

async function installed() {
  const there = await Promise.all(AGENTS.map((agent) => ipc().checkCommand(PROGRAMS[agent]).catch(() => false)));
  return AGENTS.filter((_, at) => there[at]);
}

/** Below the top of a copy, where the session is in the original. A folder that git does not know is not in the copy. */
async function sameFolder(copy: string, top: string | undefined, cwd: string) {
  const below = top && cwd.startsWith(top) ? cwd.slice(top.length) : "";
  const isThere = below && (await ipc().invoke("file.listDir", { dirPath: copy + below }).then(({ success }) => success, () => false));
  return isThere ? copy + below : copy;
}

/** Two agents get the same request, each in a copy of this project. Nobody is taken away meanwhile. */
export function useLetTwoTry(sessionId: string) {
  const { sessions, openFolder } = useLayout();
  /** Gives back what was in the way. */
  return useHandler(async (request: string, more: Along): Promise<string | null> => {
    const there = await installed();
    if (!there.length) return "Neither Claude Code nor Codex is installed on this computer.";
    const agents = there.length > 1 ? there : [there[0], there[0]];
    const names = there.length > 1 ? agents : agents.map((agent, at) => `${agent} ${at + 1}`);
    const id = newId();
    noteMaking(sessionId, { id, sides: names.map((name) => ({ name })) });
    const title = request.trim().split("\n")[0].slice(0, LONGEST_NAME);
    const copies: string[] = [];
    try {
      const summary = await ask(sessionId, "summary");
      for (const name of names) copies.push((await ask(sessionId, "makeCopy", { name: `${name}: ${title}`, asItIs: true })).path);
      along.set(id, more);
      for (const [side, agent] of agents.entries()) {
        const copy = copies[side];
        const folder = await sameFolder(copy, summary?.top, sessions.get(sessionId)?.cwd ?? "");
        const made = await openFolder(sessionId, folder, names[side], "below", { id, of: sessionId, side, agent, request, copy });
        // An agent starts when somebody looks at its session, see shared/comebacks.cjs. Nobody has to go to these.
        ipc().send(IPC.TERMINAL_WRITE, { id: made, data: "" });
      }
      return null;
    } catch (error) {
      for (const path of copies) await ask(sessionId, "letGo", { path }).catch(() => {});
      return sayCopyError(error, "The copies could not be made.");
    } finally {
      noteMaking(sessionId, null);
    }
  });
}
