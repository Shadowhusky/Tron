import { useState } from "react";
import { useHandler } from "../../hooks/useHandler";
import { actInApp } from "../../services/conversations";
import type { Told } from "../../services/tellSession";
import type { TerminalSession } from "../../types";
import { newId } from "../../utils/id";
import { isHere } from "../../utils/machines";
import { sayError } from "../../utils/sayError";
import { useSummary } from "../changes/look";
import { isDone, noteMaking, useTries } from "./tries";
import { sayTheyStay, useKeep } from "./useKeep";
import { useLetTwoTry } from "./useLetTwoTry";

const inWords = (error: unknown) => sayError(error) || "The computer does not answer.";

/** Two agents that try the same for a session, and the comparison of what they did. */
export function useTwo(sessionId: string, session?: TerminalSession) {
  const tries = useTries(sessionId);
  const summary = useSummary(sessionId);
  const tryHere = useLetTwoTry(sessionId);
  const keepHere = useKeep(sessionId);
  const isInApp = !!session?.inApp;
  const [isOpen, compare] = useState(false);
  if (isOpen && !isDone(tries)) compare(false);

  /** The copies and the agents belong to the app, so a device has it done there. */
  const tryInApp = async (request: string, { images, attachment }: Omit<Told, "text">): Promise<string | null> => {
    noteMaking(sessionId, { id: newId(), sides: [{ name: "Claude Code" }, { name: "Codex" }] });
    return actInApp(sessionId, "two", { request, images, attachment }).catch(inWords).finally(() => noteMaking(sessionId, null));
  };
  const keep = useHandler(async (id: string, side: number): Promise<string | null> => {
    if (!isDone(tries) || tries.id !== id) return "Something has changed there. Look once more.";
    if (!isInApp) return keepHere(tries, side);
    const problem = await actInApp(sessionId, "keep", { id, side }).catch(inWords);
    if (!problem) sayTheyStay(tries.sides.length);
    return problem;
  });

  // Nobody has to go there for a yes. On a device its terminal is not at hand, and the card leads there.
  const asks = isInApp ? undefined : tries?.sides.find(({ needsYou }) => needsYou);
  return {
    tries,
    asker: asks?.sessionId ? { sessionId: asks.sessionId, whose: asks.name } : undefined,
    /** Their work is on screen, and the box asks which one is kept. */
    compared: isOpen && isDone(tries) ? tries : null,
    compare,
    canTry: !tries && !!session && isHere(session) && !session.inApp?.machine && !session.attempt && !!summary?.branch && !summary.copy,
    letTwoTry: isInApp ? tryInApp : tryHere,
    keep,
  };
}
