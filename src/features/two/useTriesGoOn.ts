import { useEffect, useRef } from "react";
import { IPC } from "../../constants/ipc";
import { useLayout } from "../../contexts/LayoutContext";
import { useStatuses } from "../../contexts/MachineContext";
import { useHandler } from "../../hooks/useHandler";
import { agentThere, quietFor, readActivity } from "../../services/agentActivity";
import { isAtPrompt } from "../../services/blocks";
import { askLastSaid } from "../../services/lastSaid";
import { useStopped } from "../../services/limits";
import { readWait } from "../../services/terminalBuffer";
import { tellSession } from "../../services/tellSession";
import type { Attempt, TerminalSession } from "../../types";
import { isHere } from "../../utils/machines";
import { ask } from "../changes/ask";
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
/** Whoever does not listen for so long waits for something itself. */
const STUCK_MS = 30_000;

/** What this window knows of an agent that tries something. */
interface Watch {
  since: number;
  isTelling?: boolean;
  /** So often it was told since this page is there. */
  told: number;
  isChecked?: boolean;
  worked?: boolean;
  quietSince?: number;
  isJudged?: boolean;
}

/** Tells each of two agents its request as soon as it listens, and notes when it is through. */
export function useTriesGoOn() {
  const { sessions, noteAttempt } = useLayout();
  const statuses = useStatuses();
  const stopped = useStopped();
  const watches = useRef(new Map<string, Watch>());

  const tell = async ({ id, attempt }: TerminalSession, watch: Watch) => {
    const listens = watch.told < TRIES && agentThere(id) === attempt!.agent && !statuses.get(id)?.permission && /^(keys|line)$/.test(readWait(id) ?? "") && !readActivity(id).works && quietFor(id) > SETTLED_MS;
    if (!listens || watch.isTelling) return;
    watch.isTelling = true;
    const isTold = await tellSession(id, { text: attempt!.request, ...alongWith(attempt!.id) });
    watch.isTelling = false;
    if (!isTold) return;
    watch.told++;
    watch.isChecked = false;
    watch.quietSince = undefined;
    noteAttempt(id, { toldAt: Date.now(), isStuck: undefined });
  };
  /** What came while an agent was still starting can be lost. */
  const check = async (id: string, watch: Watch) => {
    watch.isChecked = true;
    const said = await askLastSaid(id);
    const isUnheard = said !== undefined && !said?.text && !said?.isAsked;
    if (isUnheard && !watch.worked) noteAttempt(id, { toldAt: undefined, isStuck: watch.told >= TRIES || undefined });
  };
  /** It got its request before this page was there, so only its conversation knows how far it came. */
  const judge = async (id: string, watch: Watch, doneAt: number) => {
    if (watch.isJudged) return;
    watch.isJudged = true;
    const said = await askLastSaid(id);
    if (!watch.worked) noteAttempt(id, { doneAt, isCut: !said?.isOver || undefined });
  };

  const look = useHandler(() => {
    const now = Date.now();
    for (const session of sessions.values()) {
      const { id, attempt } = session;
      if (!attempt) continue;
      const { toldAt, doneAt } = attempt;
      let watch = watches.current.get(id);
      if (!watch) {
        watches.current.set(id, (watch = { since: now, told: 0 }));
        // An agent starts when somebody looks at its session, see shared/comebacks.cjs. Nobody has to go to these.
        if (!toldAt) window.electron?.ipcRenderer.send(IPC.TERMINAL_WRITE, { id, data: "" });
      }
      const status = statuses.get(id);
      if (!toldAt) {
        // Somebody has told it themselves.
        if (attempt.isStuck && status?.active && !status.permission) noteAttempt(id, { toldAt: now, isStuck: undefined });
        void tell(session, watch);
        if (!attempt.isStuck && now - watch.since > STUCK_MS) noteAttempt(id, { isStuck: true });
        continue;
      }
      // One that has reached a limit goes on later.
      if (status?.active || status?.permission || stopped.some(({ sessionId }) => sessionId === id)) {
        watch.worked = true;
        watch.quietSince = undefined;
        if (doneAt) noteAttempt(id, { doneAt: undefined, isCut: undefined });
        continue;
      }
      if (doneAt) continue;
      if (watch.told && !watch.worked && !watch.isChecked && now - toldAt > HEARD_MS) void check(id, watch);
      watch.quietSince ??= now;
      const rests = now - watch.quietSince;
      if (watch.told || watch.worked) {
        if (rests > (watch.worked || isAtPrompt(id) ? RESTS_MS : NEVER_MS)) noteAttempt(id, { doneAt: watch.quietSince });
      } else if (rests > (agentThere(id) ? NEVER_MS : RESTS_MS)) void judge(id, watch, toldAt);
    }
  });

  // The copy of one that somebody has closed goes as well, but not at once.
  const known = useRef(new Map<string, Attempt>());
  useEffect(() => {
    for (const [id, { of, copy }] of known.current) {
      if (sessions.has(id)) continue;
      known.current.delete(id);
      const asks = sessions.has(of) ? of : ([...sessions.values()].find(isHere)?.id ?? of);
      void ask(asks, "letGo", { path: copy }).catch(() => {});
    }
    for (const { id, attempt } of sessions.values()) if (attempt) known.current.set(id, attempt);
  }, [sessions]);

  const isAny = [...sessions.values()].some(({ attempt }) => attempt);
  useEffect(() => {
    if (!isAny) return;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [isAny, look]);
}
