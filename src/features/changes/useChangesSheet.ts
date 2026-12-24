import { useEffect, useRef, useState } from "react";
import { useHandler } from "../../hooks/useHandler";
import { hideChanges, showChanges, useChanges } from "./sheet";

type Face = "thread" | "changes";

/**
 * The changes take the place of the conversation. Closing them brings back what was there: the conversation, or
 * the terminal alone. While the place closes, the changes stay in it.
 */
export function useChangesSheet(sessionId: string, open: boolean, setOpen: (open: boolean) => void) {
  const { shown, thread } = useChanges(sessionId);
  const [face, setFace] = useState<Face>(shown ? "changes" : "thread");
  const [was, setWas] = useState({ shown, open, back: open });

  if (shown !== was.shown || open !== was.open) {
    const back = shown && !was.shown ? open : was.back;
    setWas({ shown, open, back });
    if (shown) setFace("changes");
    else if (was.shown ? back || thread : open) setFace("thread");
  }

  const before = useRef(shown);
  const follow = useHandler(() => {
    if (shown === before.current) return;
    before.current = shown;
    if (shown) {
      if (!open) setOpen(true);
    } else if (thread) setOpen(true);
    else if (!was.back) setOpen(false);
  });
  useEffect(follow, [shown, follow]);

  const leave = useHandler(() => {
    if (!open && shown) hideChanges(sessionId);
  });
  useEffect(leave, [open, leave]);

  return { face, shown, toggle: () => (shown ? hideChanges : showChanges)(sessionId), close: () => hideChanges(sessionId), toThread: () => hideChanges(sessionId, true) };
}
