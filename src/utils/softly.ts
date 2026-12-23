import { flushSync } from "react-dom";

/** React draws what changes after a promise a little later. */
const NEXT_TASK = 16;
/** Longer than this the change does not wait for a picture of what was there before. */
const PATIENCE = 100;

/** Changes a large part of the window: the picture before fades into the one after, instead of being cut off. */
export function softly(change: () => unknown) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || still || document.visibilityState !== "visible") return void change();
  let begun = false;
  const transition = document.startViewTransition(async () => {
    begun = true;
    let over: unknown;
    flushSync(() => {
      over = change();
    });
    if (over instanceof Promise) await over.then(() => new Promise((done) => setTimeout(done, NEXT_TASK)));
  });
  transition.ready.catch(() => {});
  setTimeout(() => begun || transition.skipTransition(), PATIENCE);
}
