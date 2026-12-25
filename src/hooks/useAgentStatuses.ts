import { useContext, useEffect, useRef, useState } from "react";
import { IPC } from "../constants/ipc";
import { AgentContext } from "../contexts/AgentContext";
import { useLayout } from "../contexts/LayoutContext";
import { isAsked } from "../features/command/asks";
import { programIn } from "../features/terminal/waiting";
import { agentThere, forgetActivity, notePrinted, readActivity } from "../services/agentActivity";
import { isAtPrompt, runningCommand } from "../services/blocks";
import { readAgentTitle, readProgramStatus } from "../services/programSays";
import { readWait } from "../services/terminalBuffer";
import { resolveAgentLabel, stepAgentWatch, stepSignalWatch, type AgentWatch, type SignalWatch } from "../utils/agentStatusDisplay";
import { useHandler } from "./useHandler";

/** What goes on in a session where an agent or a program is busy or waits for somebody. The others have none. */
export interface AgentStatus {
  sessionId: string;
  active: boolean;
  /** Somebody is needed there. */
  permission: boolean;
  /** For so long it works. */
  elapsedSeconds?: number;
}

const LOOK_EVERY_MS = 500;

const same = (a: AgentStatus[], b: AgentStatus[]) =>
  a.length === b.length &&
  a.every((one, i) => one.sessionId === b[i].sessionId && one.active === b[i].active && one.permission === b[i].permission && one.elapsedSeconds === b[i].elapsedSeconds);

const tell = (event: string, detail: object) => window.dispatchEvent(new CustomEvent(event, { detail }));

/** Looks at every session twice a second, and tells when an agent has finished or somebody is needed. */
export function useAgentStatuses(): AgentStatus[] {
  const store = useContext(AgentContext);
  const { sessions } = useLayout();
  const [statuses, setStatuses] = useState<AgentStatus[]>([]);
  /** How the work of an agent goes on from look to look: for one that says it itself, and for one that is watched. */
  const reported = useRef(new Map<string, SignalWatch>());
  const watched = useRef(new Map<string, AgentWatch>());
  const asking = useRef(new Set<string>());

  const labelOf = (id: string) => {
    const session = sessions.get(id);
    return resolveAgentLabel({ cliTitle: readProgramStatus(id)?.title ?? readAgentTitle(id), brand: agentThere(id), cwd: session?.cwd, tabTitle: session?.title });
  };

  const lookAt = (id: string, now: number): AgentStatus | null => {
    const own = store?.getSessionSnapshot(id);
    if (own?.isAgentRunning || own?.pendingCommand != null) {
      watched.current.delete(id);
      return { sessionId: id, active: true, permission: own.pendingCommand != null || readWait(id) === "secret" };
    }

    // It waits for a yes to something it wants from Tron, whatever it says of itself.
    if (isAsked(id)) return { sessionId: id, active: true, permission: true };

    const { works, asks, said, seconds } = readActivity(id, now);
    let step;
    if (said) {
      step = stepSignalWatch(reported.current.get(id), said.state, now);
      reported.current.set(id, step.watch);
      watched.current.delete(id);
    } else {
      reported.current.delete(id);
      // That a command has ended is told already.
      if (isAtPrompt(id)) watched.current.delete(id);
      else watched.current.set(id, (step = stepAgentWatch(watched.current.get(id), { active: works || asks, permission: asks }, now)).watch);
    }
    if (step?.event) tell("tron:externalAgent", { sessionId: id, kind: step.event, label: labelOf(id), waitsFor: said?.kind });
    if (step && (works || asks)) {
      const since = step.watch.turnStart ?? now;
      return { sessionId: id, active: true, permission: asks, elapsedSeconds: seconds ?? Math.floor((now - since) / 1000) };
    }

    // A program that asks something waits for the person as much as an agent does.
    const wait = readWait(id);
    const asksSomething = wait === "answer" || wait === "secret";
    if (asksSomething && !asking.current.has(id)) {
      const program = programIn(runningCommand(id) ?? "", wait) ?? "A program";
      tell("tron:programAsks", { sessionId: id, program, secret: wait === "secret" });
    }
    asking.current[asksSomething ? "add" : "delete"](id);
    return asksSomething && !store?.isSeen(id) ? { sessionId: id, active: false, permission: true } : null;
  };

  const lookedAt = useRef(0);
  const look = useHandler(() => {
    const now = (lookedAt.current = Date.now());
    const found = [...sessions.keys()].flatMap((id) => lookAt(id, now) ?? []);
    setStatuses((before) => (same(before, found) ? before : found));
  });
  useEffect(() => {
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    const stop = window.electron?.ipcRenderer?.on?.(IPC.TERMINAL_INCOMING_DATA, ({ id }: { id: string }) => {
      notePrinted(id);
      // Nobody can see the window, and its timer comes once a minute in the end.
      if (Date.now() - lookedAt.current > 2 * LOOK_EVERY_MS) look();
    });
    return () => {
      clearInterval(timer);
      stop?.();
    };
  }, [look]);

  useEffect(() => forgetActivity((id) => sessions.has(id)), [sessions]);

  return statuses;
}
