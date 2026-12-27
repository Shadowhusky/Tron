import { useState } from "react";
import { useHandler } from "../../hooks/useHandler";
import type { TerminalSession } from "../../types";
import { isHere } from "../../utils/machines";
import { useSummary } from "../changes/look";
import { isDone, useTries } from "./tries";
import { useKeep } from "./useKeep";
import { useLetTwoTry } from "./useLetTwoTry";

/** Two agents that try the same for a session, and the comparison of what they did. */
export function useTwo(sessionId: string, session?: TerminalSession) {
  const tries = useTries(sessionId);
  const summary = useSummary(sessionId);
  const letTwoTry = useLetTwoTry(sessionId);
  const keep = useKeep(sessionId);
  const [isOpen, compare] = useState(false);
  if (isOpen && !isDone(tries)) compare(false);
  return {
    tries,
    /** Their work is on screen, and the box asks which one is kept. */
    compared: isOpen && isDone(tries) ? tries : null,
    compare,
    canTry: !tries && !!session && isHere(session) && !session.inApp && !session.attempt && !!summary?.branch && !summary.copy,
    letTwoTry,
    keep: useHandler(async (at: number) => (isDone(tries) ? keep(tries, at) : null)),
  };
}
