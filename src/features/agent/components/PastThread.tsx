import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { PAST, type Past } from "../../../services/pastConversations";
import type { AgentStep } from "../../../types";
import { extractFilename } from "../../../utils/platform";
import { ThreadContext, type ThreadActions } from "../threadContext";
import { keepReading } from "../threadModel";
import { useMarked } from "../useFindText";
import { useFollow } from "../useFollow";
import { useNear } from "../useNear";
import { usePastThread } from "../usePastThread";
import { Earlier } from "./Earlier";
import { InPlace } from "./InPlace";
import { ThreadSection } from "./ThreadSection";

const NOTHING = () => {};
const NONE: AgentStep[] = [];

interface PastThreadProps {
  past: Past;
  when: string;
  /** What was looked for. It is marked. */
  words: string[];
  onBack: () => void;
  onGoOn: () => void;
}

/** A past conversation to read, at the place where something was found. Its agent only starts when somebody goes on. */
export function PastThread({ past, when, words, onBack, onGoOn }: PastThreadProps) {
  const { shown, onEarlier, onLater } = usePastThread(past);
  const { steps = NONE, cwd, added = 0, pieces = 0, isBegun = false, isEnd = true, isAround = false } = shown ?? {};
  const [read] = useState(keepReading);
  const sections = useMemo(() => read(steps, { running: false, pending: null, cwd, added }), [read, steps, cwd, added]);
  // The request where it was found shows all that was done. The others keep it in one row.
  const [found, setFound] = useState<string>();
  if (!found && sections.length) setFound(sections.at(-1)!.key);

  const { scroller, content, hold, before, after } = useFollow({ saved: 0, onSave: NOTHING, onSettled: NOTHING, stays: true });
  useMarked({ scroller, content }, words, { isThere: !!found, isAround });
  // Nothing comes in around it before the place itself was drawn.
  const [isDrawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!isAround) return;
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => setDrawn(true))));
    return () => cancelAnimationFrame(frame);
  }, [isAround]);
  const end = useRef<HTMLParagraphElement>(null);
  useNear(end, "below", isDrawn && !isEnd, onLater);

  useEffect(() => scroller.current!.focus({ preventScroll: true }), [scroller]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") onBack();
    else if (e.key !== "Enter" || (e.target as Element).closest("button, a")) return;
    // The press that has opened this may still be held.
    else if (!e.repeat) onGoOn();
    e.preventDefault();
  };

  const { agent } = past;
  const actions = useMemo<ThreadActions>(() => ({ sessionId: PAST, isSsh: false, agent, put: NOTHING, ask: NOTHING, hold, wholeThoughts: false, setWholeThoughts: NOTHING }), [agent, hold]);
  return (
    <ThreadContext value={actions}>
      <div className="past" data-testid="past-thread" onKeyDown={onKeyDown}>
        <header>
          <button type="button" className="icon-button" aria-label="Back to what was found" title="Back" onClick={onBack}>
            <ArrowLeft />
          </button>
          <h2>{past.title}</h2>
          <time>{when}</time>
        </header>
        <div className="thread" data-measured={isDrawn || undefined} data-there={isAround || shown === null || undefined}>
          <div ref={scroller} className="thread-scroll" tabIndex={0} aria-label="Conversation">
            {found && <Earlier isDrawn={isDrawn} hides={false} onNear={isBegun ? undefined : onEarlier} />}
            <InPlace above={`${-added} ${pieces}`} before={before} after={after} />
            <div ref={content}>
              {sections.map((section) => <ThreadSection key={section.key} section={section} last={false} folds={section.key !== found} />)}
            </div>
            <p ref={end} />
            {shown === null && <p className="palette-none">Its file is gone, or cannot be read.</p>}
          </div>
        </div>
        <footer>
          <span>{agent} in {extractFilename(past.folder) || past.folder}</span>
          <button type="button" className="button" data-kind="primary" onClick={onGoOn}>
            {past.openIn ? "Show it" : past.isElsewhere ? "Go on with a copy" : "Go on"}
          </button>
        </footer>
      </div>
    </ThreadContext>
  );
}
