import { useEffect, useRef, useState } from "react";
import { STORAGE_KEYS } from "../../constants/storage";
import { useHandler } from "../../hooks/useHandler";
import { memory } from "../../services/memory";
import { isAwaited } from "../../services/programSays";
import { opensWithWords } from "../../services/said";
import { isOfApp } from "../terminal/useLead";
import { useTheirThread } from "./useTheirThread";

/** So long a session that was just opened may take to tell what runs there. */
const LONGEST_MS = 4_000;
/** An agent that is only on its way there needs longer, and so do its words on a slow connection. */
const COMES_MS = 25_000;
const LOOK_MS = 500;
/** Until then nobody has begun to read what the terminal shows. */
const UNSEEN_MS = 800;

/**
 * What the agent in a terminal and somebody have said, while `open`. On a phone a session opens with these words, for
 * they are hard to read in a terminal that narrow. Whoever goes back to the terminal finds the next ones there too,
 * until they choose the words again. Once somebody has touched what they see, it stays.
 */
export function useWordsFirst(sessionId: string, { isInFront, open }: { isInFront: boolean; open: boolean }) {
  const [looks, setLooks] = useState(opensWithWords);
  if (open && looks) setLooks(false);
  const isLooking = looks && isInFront && !open;
  const theirs = useTheirThread(sessionId, open || isLooking, isLooking);

  const [was, setWas] = useState(false);
  const [covers, setCovers] = useState(false);
  const isNothing = theirs === null || theirs?.steps.length === 0;
  const isComing = covers && !isNothing && (isLooking || (open && !theirs));
  if (was !== isLooking) {
    setWas(isLooking);
    if (isLooking) setCovers(isOfApp(sessionId));
  } else if (covers && !isComing) setCovers(false);

  const isTooLate = useHandler((since: number) => Date.now() - since > (theirs === undefined || isAwaited(sessionId) ? COMES_MS : LONGEST_MS));
  useEffect(() => {
    if (!isLooking) return;
    const since = Date.now();
    const timer = setInterval(() => isTooLate(since) && setLooks(false), LOOK_MS);
    return () => clearInterval(timer);
  }, [isLooking, isTooLate]);

  const seenAt = useRef(Infinity);
  useEffect(() => {
    if (!isComing) seenAt.current = Date.now();
  }, [isLooking, isComing]);
  return {
    theirs,
    isLooking,
    /** They will stand there in a moment, so the terminal need not be shown before. */
    isComing,
    /** Nobody has seen the terminal yet, so the sheet can stand there instead of sliding in. */
    isUnseen: () => Date.now() - seenAt.current < UNSEEN_MS,
    /** Somebody has touched what they see. */
    touch: () => !isComing && setLooks(false),
    choose: (words: boolean) => memory.set(STORAGE_KEYS.TERMINAL_FIRST, String(!words)),
  };
}
