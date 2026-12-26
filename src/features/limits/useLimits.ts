import { useEffect, useState } from "react";
import { goOnThen, useStopped, type Stopped } from "../../services/limits";
import { sayLimit, type Words } from "./words";

export interface Reached extends Words {
  /** The same for as long as it is the same limit. */
  id: string;
  sessions: string[];
  goesOn: boolean;
  act: () => void;
}

/** A timer cannot wait for longer than some weeks. */
const LONGEST_MS = 24 * 60 * 60 * 1000;

/** What agents have stopped at. Those of one plan stop at the same limit, and one press counts for all of them. */
export function useLimits(): Reached[] {
  const stopped = useStopped();
  const [now, setNow] = useState(Date.now);
  const next = Math.min(...stopped.map(({ until }) => until).filter((until) => until > now));
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, next - Date.now()), LONGEST_MS));
    return () => clearTimeout(timer);
  }, [next, now]);

  const groups = new Map<string, Stopped[]>();
  for (const one of stopped) {
    const id = [one.kind, one.until, one.goesOn, one.failed].join(" ");
    groups.set(id, [...(groups.get(id) ?? []), one]);
  }
  return [...groups].map(([id, agents]) => {
    const words = sayLimit(agents[0], agents.length > 1 ? agents.length : agents[0].agent, now);
    const sessions = agents.map(({ sessionId }) => sessionId);
    return { id, ...words, sessions, goesOn: agents[0].goesOn, act: () => void goOnThen(sessions, words.wants) };
  });
}
