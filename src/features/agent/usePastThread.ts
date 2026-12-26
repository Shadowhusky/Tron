import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Have } from "../../../shared/transcript.cjs";
import { useHandler } from "../../hooks/useHandler";
import { readPast, type Past } from "../../services/pastConversations";
import type { AgentStep } from "../../types";
import { TheirThread } from "./theirThread";
import { countSections } from "./threadModel";

interface Read {
  steps: AgentStep[];
  /** Where it was about. */
  cwd?: string;
  /** So many requests have come in above the first ones, in so many pieces. */
  added: number;
  pieces: number;
  /** Everything before, and everything behind it, has been read. */
  isBegun: boolean;
  isEnd: boolean;
  /** Something behind the place is there as well, if there is anything. At first the place is what stands last. */
  isAround: boolean;
}

/**
 * A past conversation as it stands in its file, around the place where something was found, and more of it on the way up
 * and down. Undefined until it is read for the first time, and null when it is gone.
 */
export function usePastThread({ id, place }: Past) {
  const [shown, setShown] = useState<Read | null>();
  const read = useRef<{ have: Have; thread: TheirThread; added: number; pieces: number; isEnd: boolean } | null>(null);
  const asking = useRef<Promise<void>>(Promise.resolve());

  const ask = async (earlier = false) => {
    const now = read.current;
    const part = await readPast(now ? { id, have: now.have, earlier } : { id, place });
    if (!part) return setShown((was) => (was ? { ...was, isAround: true } : null));
    const { said, isEnd = false, cwd, ...have } = part;
    if (!now) read.current = { have, thread: new TheirThread(said, have.key), added: 0, pieces: 0, isEnd };
    else if (earlier) {
      const count = countSections(now.thread.steps, false);
      Object.assign(now, { have, added: now.added + countSections(now.thread.addEarlier(said), false) - count, pieces: now.pieces + 1 });
    } else {
      now.thread.add(said);
      Object.assign(now, { have, isEnd });
    }
    const { thread: { steps }, added, pieces, isEnd: isAtEnd } = read.current!;
    const show = () => setShown({ steps, cwd, added, pieces, isBegun: !have.from, isEnd: isAtEnd, isAround: !!now || isAtEnd });
    // What was found stands last until more comes in below. The page has to see it like that once.
    if (now) show();
    else flushSync(show);
    if (!now && !isAtEnd) await ask();
  };
  /** One question after the other, for each goes on where the last one ended. */
  const next = useHandler((earlier?: boolean) => (asking.current = asking.current.then(() => ask(earlier))));

  useEffect(() => {
    read.current = null;
    void next();
  }, [id, place, next]);

  return { shown, onEarlier: () => next(true), onLater: () => next(false) };
}
