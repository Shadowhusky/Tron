import { useMemo, useSyncExternalStore } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { useSessionNames, useStatuses } from "../../contexts/MachineContext";
import { appSessions, watchAppSessions } from "../../services/appSessions";
import type { Attempt } from "../../types";
import { leaves } from "../../utils/machines";

/** One of two agents that try the same, as the session sees it where they were asked for. */
export interface Side {
  /** What its session is called. One agent can try twice. */
  name: string;
  /** Not there yet while its copy is made. */
  sessionId?: string;
  attempt?: Omit<Attempt, "request">;
  needsYou?: boolean;
}
export interface Tries {
  id: string;
  sides: Side[];
}
type There = Side & Required<Pick<Side, "sessionId" | "attempt">>;
/** They are through with it. One that was closed does not count any more. */
export interface Done extends Tries {
  sides: There[];
}

/** Copies are being made for these, by the session that asked. */
const making = new Map<string, Tries>();
const watchers = new Set<() => void>();
const watch = (then: () => void) => {
  watchers.add(then);
  return () => void watchers.delete(then);
};
export function noteMaking(sessionId: string, tries: Tries | null) {
  if (tries) making.set(sessionId, tries);
  else making.delete(sessionId);
  watchers.forEach((then) => then());
}

/** The two agents that try what was asked in a session. A device hears of them from the app. */
export function useTries(sessionId: string): Tries | null {
  const { tabs, sessions } = useLayout();
  const names = useSessionNames();
  const statuses = useStatuses();
  const shared = useSyncExternalStore(watchAppSessions, appSessions);
  const begun = useSyncExternalStore(watch, () => making.get(sessionId) ?? null);
  const isInApp = !!sessions.get(sessionId)?.inApp;
  return useMemo(() => {
    const own: There[] = isInApp
      ? shared.flatMap(({ id, name, attempt, needsYou }) => (attempt?.of === sessionId ? [{ name, sessionId: id, attempt, needsYou }] : []))
      : tabs.flatMap((tab) => leaves(tab.root)).flatMap(({ sessionId: id }) => {
          const attempt = sessions.get(id)?.attempt;
          return attempt?.of === sessionId ? [{ name: names.get(id) ?? attempt.agent, sessionId: id, attempt, needsYou: !!statuses.get(id)?.permission }] : [];
        });
    const id = begun?.id ?? own.at(-1)?.attempt.id;
    if (!id) return null;
    const there = own.filter(({ attempt }) => attempt.id === id).sort((a, b) => a.attempt.side - b.attempt.side);
    return { id, sides: begun ? begun.sides.map((side, at) => there.find(({ attempt }) => attempt.side === at) ?? side) : there };
  }, [begun, isInApp, names, sessions, sessionId, shared, statuses, tabs]);
}

export const isDone = (tries: Tries | null): tries is Done => !!tries?.sides.length && tries.sides.every(({ attempt }) => attempt?.doneAt);
