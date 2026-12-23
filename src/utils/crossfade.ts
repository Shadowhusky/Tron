import { flushSync } from "react-dom";

/** Longer than this the change does not wait for a picture of what was there before. */
const PATIENCE = 100;

/**
 * Changes how the whole window looks: the picture before fades into the one after. While they fade, the browser gives no
 * press to what is below. So a press ends them, and then goes where it was meant to.
 */
export function crossfade(change: () => void) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || still || document.visibilityState !== "visible") return change();
  let begun = false;
  const transition = document.startViewTransition(() => {
    begun = true;
    flushSync(change);
  });
  transition.ready.catch(() => {});
  setTimeout(() => begun || transition.skipTransition(), PATIENCE);

  const over = new AbortController();
  const isLost = (e: Event) => e.target === document.documentElement;
  window.addEventListener("pointerdown", (e) => isLost(e) && transition.skipTransition(), { capture: true, signal: over.signal });
  window.addEventListener(
    "click",
    (e) => {
      if (!isLost(e)) return;
      e.stopPropagation();
      document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("button, a, label, input")?.click();
    },
    { capture: true, signal: over.signal },
  );
  // A press that began while they faded can end a moment later.
  void transition.finished.finally(() => setTimeout(() => over.abort(), 1000));
}
