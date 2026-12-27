import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { Asked, Failure, Followed, Found } from "../../shared/checks.cjs";
import { IPC } from "../constants/ipc";
import { subscribeBlocks } from "./blocks";
import { onConnectionChange } from "./ws-bridge";

const ask = <T>(asked: Asked) => window.electron!.ipcRenderer.invoke(IPC.CHECKS, asked) as Promise<T>;
export const checksOf = (sessionId: string) => ask<Found | null>({ act: "of", sessionId });
export const failureOf = (sessionId: string, sha: string) => ask<Failure | null>({ act: "logs", sessionId, sha });
/** Starts again on GitHub what has failed. Says what stands against it, if anything. */
export const repeatChecks = (sessionId: string, sha: string) => ask<string | null>({ act: "repeat", sessionId, sha });
/** Whether an agent gets by itself what fails on the branch of a session, until everything has passed. */
export const keepFixing = (sessionId: string, isOn: boolean) => ask<void>({ act: "keep", sessionId, isOn });
/** Whether something can be typed there without becoming a part of what somebody has begun. */
export const isFree = (sessionId: string) => ask<boolean>({ act: "isFree", sessionId });
/** Somebody has seen how it went, or it was handed on. */
export const putAway = ({ sessionId, top, sha }: Followed, isHanded = false) => void ask({ act: "away", sessionId, top, sha, isHanded }).catch(() => {});

let followed: Followed[] = [];
const watchers = new Set<() => void>();
const watch = (then: () => void) => {
  watchers.add(then);
  return () => void watchers.delete(then);
};
/** What was pushed from sessions a while ago, with how its checks go. */
export const useFollowed = () => useSyncExternalStore(watch, () => followed);

/** `isFirst`: what the page finds at its start is no news. */
function hear(now: Followed[], isFirst = false) {
  const before = new Map(followed.map((one) => [one.sha + one.branch, one]));
  followed = now;
  watchers.forEach((then) => then());
  if (isFirst) return;
  for (const one of now) {
    const was = before.get(one.sha + one.branch);
    if (one.isNews && !was?.isNews) window.dispatchEvent(new CustomEvent("tron:checks", { detail: one }));
  }
}

const PUSHES = /\bgit\b[^|;&\n]*\spush\b/;
/** An agent that pushes goes on afterwards, and somebody can have it run a command without a turn of its own. */
const EVERY_MS = 15_000;
/** What a terminal shows of the past goes by in no time. */
const REAL_MS = 200;

/** Looks in these sessions whether something was pushed: when a command or an agent is through, and now and then where an agent prints. */
export function useChecksWatch(sessions: string[], works: string[]) {
  const latest = useRef({ sessions, works });
  const look = useCallback((sessionId: string, isPush?: boolean) => {
    if (latest.current.sessions.includes(sessionId)) void ask({ act: "look", sessionId, isPush }).catch(() => {});
  }, []);
  useEffect(() => {
    const before = latest.current;
    latest.current = { sessions, works };
    for (const id of before.works) if (!works.includes(id)) look(id);
  }, [sessions, works, look]);

  useEffect(() => {
    const catchUp = () => void ask<Followed[]>({ act: "list" }).then((now) => hear(now, true), () => {});
    catchUp();
    const stops = [
      window.electron?.ipcRenderer?.on?.(IPC.CHECKS_CHANGED, (now: Followed[] | null) => hear(now ?? [])),
      onConnectionChange((connected) => connected && catchUp()),
    ];
    const ended = new Map<string, string>();
    stops.push(subscribeBlocks((id, blocks) => {
      const last = blocks.at(-1);
      if (!last || last.open || ended.get(id) === last.id) return;
      ended.set(id, last.id);
      look(id, last.exitCode === 0 && last.finishedAt - last.startedAt > REAL_MS && PUSHES.test(last.command));
    }));
    const next = new Map<string, number>();
    const waiting = new Map<string, ReturnType<typeof setTimeout>>();
    const onPrint = (e: Event) => {
      const { sessionId } = (e as CustomEvent<{ sessionId: string }>).detail;
      if (waiting.has(sessionId)) return;
      // Later and not never: it may have been the last thing that it prints.
      waiting.set(sessionId, setTimeout(() => {
        waiting.delete(sessionId);
        next.set(sessionId, Date.now() + EVERY_MS);
        look(sessionId);
      }, Math.max(0, (next.get(sessionId) ?? 0) - Date.now())));
    };
    window.addEventListener("tron:agentPrints", onPrint);
    return () => {
      window.removeEventListener("tron:agentPrints", onPrint);
      waiting.forEach(clearTimeout);
      stops.forEach((stop) => stop?.());
    };
  }, [look]);
}
