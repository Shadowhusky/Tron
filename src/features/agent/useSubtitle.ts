import { useEffect, useMemo, useState } from "react";
import { useHandler } from "../../hooks/useHandler";
import { headlineOf, nextShown, NOTHING_YET, timeToRead } from "./subtitle";

/** What to show of a thought while it grows: one sentence, and the headline it stands under. Null while nobody thinks. */
export function useSubtitle(thought: string | null) {
  const [shown, setShown] = useState(NOTHING_YET);
  const look = useHandler(() => setShown((was) => nextShown(thought ?? "", was, performance.now())));
  useEffect(() => {
    if (thought === null) return;
    const frame = requestAnimationFrame(look);
    // Then it could be read, and a newer one may be waiting.
    const timer = setTimeout(look, Math.max(50, shown.since + timeToRead(shown.text) - performance.now() + 5));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [thought, shown, look]);
  const headline = useMemo(() => (thought && shown.text ? headlineOf(thought.slice(0, shown.from)) : ""), [thought, shown.from, shown.text]);
  return { shown, headline };
}
