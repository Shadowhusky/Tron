import { useEffect, useRef } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { useStatuses } from "../../contexts/MachineContext";
import { useHandler } from "../../hooks/useHandler";
import { agentThere, readActivity } from "../../services/agentActivity";
import { isAtPrompt } from "../../services/blocks";
import { readWait } from "../../services/terminalBuffer";
import { tellSession } from "../../services/tellSession";
import { alongWith } from "./useLetTwoTry";

const LOOK_MS = 500;
/** An agent rests for a moment between two steps. */
const RESTS_MS = 3_000;
/** One that was never seen at work has answered at once. */
const NEVER_MS = 15_000;

/** Tells each of two agents its request as soon as it listens, and notes when it is through. */
export function useTriesGoOn() {
  const { sessions, noteAttempt } = useLayout();
  const statuses = useStatuses();
  const telling = useRef(new Set<string>());
  const worked = useRef(new Set<string>());
  const quietSince = useRef(new Map<string, number>());

  const look = useHandler(() => {
    const now = Date.now();
    for (const { id, attempt } of sessions.values()) {
      if (!attempt) continue;
      const { toldAt, doneAt, agent, request } = attempt;
      const status = statuses.get(id);
      if (!toldAt) {
        const listens = agentThere(id) === agent && !status?.permission && /^(keys|line)$/.test(readWait(id) ?? "") && !readActivity(id).works;
        if (!listens || telling.current.has(id)) continue;
        telling.current.add(id);
        void tellSession(id, { text: request, ...alongWith(attempt.id) }).then((isTold) => {
          telling.current.delete(id);
          if (isTold) noteAttempt(id, { toldAt: Date.now() });
        });
        continue;
      }
      if (status?.active || status?.permission) {
        worked.current.add(id);
        quietSince.current.delete(id);
        if (doneAt) noteAttempt(id, { toldAt, doneAt: undefined });
        continue;
      }
      if (doneAt) continue;
      const since = quietSince.current.get(id) ?? now;
      quietSince.current.set(id, since);
      if (now - since > (worked.current.has(id) || isAtPrompt(id) ? RESTS_MS : NEVER_MS)) noteAttempt(id, { toldAt, doneAt: since });
    }
  });

  const isAny = [...sessions.values()].some(({ attempt }) => attempt);
  useEffect(() => {
    if (!isAny) return;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [isAny, look]);
}
