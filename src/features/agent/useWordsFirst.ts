import { useEffect, useRef, useState } from "react";
import { STORAGE_KEYS } from "../../constants/storage";
import { isAwaited } from "../../services/programSays";
import { isTouchDevice } from "../../utils/platform";

/** So long a session that was just opened may take to tell what runs there. */
const LONGEST_MS = 4_000;
/** An agent that is only on its way there needs longer. */
const COMES_MS = 25_000;
const LOOK_MS = 500;
/** Until then nobody has begun to read what the terminal shows. */
const UNSEEN_MS = 800;

/**
 * On a phone a session opens with the words of its agent, for they are hard to read in a terminal that narrow. Whoever
 * goes back to the terminal finds the next ones there too, until they choose the words again. Once somebody has touched
 * what they see, it stays.
 */
export function useWordsFirst(sessionId: string, isInFront: boolean) {
  const [looks, setLooks] = useState(() => isTouchDevice() && localStorage.getItem(STORAGE_KEYS.TERMINAL_FIRST) !== "true");
  const isLooking = looks && isInFront;
  const since = useRef(0);
  useEffect(() => {
    if (!isLooking) return;
    const began = (since.current = Date.now());
    const timer = setInterval(() => {
      if (Date.now() - began > (isAwaited(sessionId) ? COMES_MS : LONGEST_MS)) setLooks(false);
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [isLooking, sessionId]);
  return {
    isLooking,
    /** It was opened a moment ago, so the sheet can stand there instead of sliding in. */
    isUnseen: () => Date.now() - since.current < UNSEEN_MS,
    settle: () => setLooks(false),
    choose: (words: boolean) => localStorage.setItem(STORAGE_KEYS.TERMINAL_FIRST, String(!words)),
  };
}
