import { useEffect, useRef } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { useStatuses } from "../../contexts/MachineContext";
import { useHandler } from "../../hooks/useHandler";
import { agentThere, quietFor, readActivity } from "../../services/agentActivity";
import { isAtPrompt } from "../../services/blocks";
import { askLastSaid } from "../../services/lastSaid";
import { useStopped } from "../../services/limits";
import { readWait } from "../../services/terminalBuffer";
import { tellSession } from "../../services/tellSession";
import type { TerminalSession } from "../../types";
import { alongWith } from "./useLetTwoTry";

const LOOK_MS = 500;
/** One that has just drawn itself is ready to listen when nothing more comes. */
const SETTLED_MS = 700;
/** By then an agent has written down what it was asked. */
const HEARD_MS = 6_000;
const TRIES = 3;
/** An agent rests for a moment between two steps. */
const RESTS_MS = 3_000;
/** One that was never seen at work has answered at once. */
const NEVER_MS = 15_000;

/** What this window knows of an agent that tries something. */
interface Watch {
  isTelling?: boolean;
  /** So often it was told since Tron has started. */
  told: number;
  isChecked?: boolean;
  worked?: boolean;
  quietSince?: number;
}

/** Tells each of two agents its request as soon as it listens, and notes when it is through. */
export function useTriesGoOn() {
  const { sessions, noteAttempt } = useLayout();
  const statuses = useStatuses();
  const stopped = useStopped();
  const watches = useRef(new Map<string, Watch>());

  const tell = async ({ id, attempt }: TerminalSession, watch: Watch) => {
    const listens = agentThere(id) === attempt!.agent && !statuses.get(id)?.permission && /^(keys|line)$/.test(readWait(id) ?? "") && !readActivity(id).works && quietFor(id) > SETTLED_MS;
    if (!listens || watch.isTelling) return;
    watch.isTelling = true;
    const isTold = await tellSession(id, { text: attempt!.request, ...alongWith(attempt!.id) });
    watch.isTelling = false;
    if (!isTold) return;
    watch.told++;
    watch.isChecked = false;
    noteAttempt(id, { toldAt: Date.now() });
  };
  /** What came while an agent was still starting can be lost. */
  const check = async (id: string, watch: Watch) => {
    watch.isChecked = true;
    const said = await askLastSaid(id);
    const isUnheard = said !== undefined && !said?.text && !said?.isAsked;
    if (isUnheard && !watch.worked && watch.told < TRIES) noteAttempt(id, { toldAt: undefined });
  };

  const look = useHandler(() => {
    const now = Date.now();
    for (const session of sessions.values()) {
      const { id, attempt } = session;
      if (!attempt) continue;
      const watch = watches.current.get(id) ?? { told: 0 };
      watches.current.set(id, watch);
      const { toldAt, doneAt } = attempt;
      if (!toldAt) {
        void tell(session, watch);
        continue;
      }
      const status = statuses.get(id);
      // One that has reached a limit goes on later.
      if (status?.active || status?.permission || stopped.some(({ sessionId }) => sessionId === id)) {
        watch.worked = true;
        watch.quietSince = undefined;
        if (doneAt) noteAttempt(id, { toldAt, doneAt: undefined });
        continue;
      }
      if (doneAt) continue;
      if (watch.told && !watch.worked && !watch.isChecked && now - toldAt > HEARD_MS) void check(id, watch);
      watch.quietSince ??= now;
      if (now - watch.quietSince > (watch.worked || isAtPrompt(id) ? RESTS_MS : NEVER_MS)) noteAttempt(id, { toldAt, doneAt: watch.quietSince });
    }
  });

  const isAny = [...sessions.values()].some(({ attempt }) => attempt);
  useEffect(() => {
    if (!isAny) return;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [isAny, look]);
}
