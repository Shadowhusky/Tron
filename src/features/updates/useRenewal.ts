import { useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { AgentContext } from "../../contexts/AgentContext";
import { useHandler } from "../../hooks/useHandler";
import { unsavedChanges } from "../../services/drafts";
import { isOutdated, renew, watchProgram } from "../../services/program";

/** So long nobody has touched the page. */
const CALM_MS = 60_000;
const LOOK_MS = 5_000;
const TOUCHES = ["pointerdown", "pointermove", "keydown", "wheel"] as const;

/**
 * Tron was updated while this page was open. It loads the new one when nobody is busy with it: out of sight, taken up
 * again after a while, or left alone. What is typed in the box and all that is open are there again.
 */
export function useRenewal() {
  const agents = useContext(AgentContext);
  const isOld = useSyncExternalStore(watchProgram, isOutdated);
  const touchedAt = useRef(0);
  useEffect(() => {
    const touch = () => (touchedAt.current = Date.now());
    const stop = new AbortController();
    for (const kind of TOUCHES) window.addEventListener(kind, touch, { capture: true, passive: true, signal: stop.signal });
    return () => stop.abort();
  }, []);

  const look = useHandler(() => {
    const isAlone = document.hidden || Date.now() - touchedAt.current > CALM_MS;
    if (isAlone && !agents?.isWorking() && !unsavedChanges() && !document.querySelector('[role="dialog"]')) renew();
  });
  useEffect(() => {
    if (!isOld) return;
    look();
    const timer = setInterval(look, LOOK_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [isOld, look]);
}
