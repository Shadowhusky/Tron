import { useLayout } from "../../contexts/LayoutContext";
import { useSessionNames, useStatuses } from "../../contexts/MachineContext";
import { leaves } from "../../utils/machines";
import { useCurrentModel } from "../box/ModelMenu";
import { agentInTerminal } from "../changes/notes";

/** Somebody who can be told what is wrong with a page. */
export interface Hearer {
  sessionId: string;
  /** The agent, or the model that answers for Tron's own. */
  name: string;
  /** What the session is called. */
  where: string;
  /** It asks something itself, and would take what comes now for the answer. */
  needsYou: boolean;
  /** An agent that works on something else. */
  isFar?: boolean;
}

const isBeside = (a = "", b = "") => !!a && !!b && (a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`));

/**
 * Agents in the project of the session that the page was opened from come first, since the server of a page often runs in
 * one session and the agent in another. Then Tron's own agent, and then agents that work on something else.
 */
export function useHearers(source?: string): Hearer[] {
  const { tabs, sessions } = useLayout();
  const names = useSessionNames();
  const statuses = useStatuses();
  const open = tabs.flatMap((tab) => leaves(tab.root)).filter(({ contentType = "terminal", sessionId }) => contentType === "terminal" && sessions.get(sessionId)?.exited == null).map(({ sessionId }) => sessionId);
  const home = source && open.includes(source) ? source : (open[0] ?? "");
  const { models, label } = useCurrentModel(home);
  const hearer = (sessionId: string, name: string): Hearer => ({ sessionId, name, where: names.get(sessionId) ?? "", needsYou: !!statuses.get(sessionId)?.permission });
  const agents = open.flatMap((id) => {
    const name = agentInTerminal(id);
    return name ? [hearer(id, name)] : [];
  });
  const near = ({ sessionId }: Hearer) => !source || sessionId === home || isBeside(sessions.get(sessionId)?.cwd, sessions.get(home)?.cwd);
  return [
    ...agents.filter(({ sessionId }) => sessionId === home),
    ...agents.filter((one) => one.sessionId !== home && near(one)),
    ...(home && models.length && !agents.some(({ sessionId }) => sessionId === home) ? [hearer(home, label)] : []),
    ...agents.filter((one) => !near(one)).map((one) => ({ ...one, isFar: true })),
  ];
}
