import { useLayout } from "../contexts/LayoutContext";
import { useMachines, useStatuses } from "../contexts/MachineContext";
import { appSessions } from "../services/appSessions";
import { nextCalling, useNews } from "../services/news";
import { leaves } from "../utils/machines";
import { useHandler } from "./useHandler";

/** Leads to the session where somebody is needed, or else to one where something has ended meanwhile. */
export function useNextCalling() {
  const { sessions, activeSessionId, revealSession, openAppSession } = useLayout();
  const { groups } = useMachines();
  const statuses = useStatuses();
  const news = useNews();
  return useHandler(() => {
    const here = groups.flatMap((group) => group.tabs.flatMap((tab) => leaves(tab.root).map((pane) => pane.sessionId)));
    const inApp = new Map(appSessions().flatMap((one) => (sessions.has(one.id) ? [] : [[one.id, one] as const])));
    const needs = (id: string) => !!(inApp.has(id) ? inApp.get(id)!.needsYou : statuses.get(id)?.permission);
    const next = nextCalling([...here, ...inApp.keys()], activeSessionId, needs, (id) => news.has(id));
    if (!next) window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "No other session waits for you." } }));
    else if (inApp.has(next)) void openAppSession(next);
    else revealSession(next);
  });
}
