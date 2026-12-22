/**
 * Scrolls what just opened into view. A press stops that, or what is pressed moves away from under the pointer
 * and the press counts for nothing.
 */
export function bringIntoView(el: Element | null) {
  if (!el || document.querySelector(":active")) return;
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  const stop = () => {
    for (let at = el.parentElement; at; at = at.parentElement) at.scrollTo({ top: at.scrollTop, behavior: "instant" });
  };
  window.addEventListener("pointerdown", stop, { capture: true, once: true, signal: AbortSignal.timeout(1000) });
}
