import { useLayoutEffect, useSyncExternalStore } from "react";
import { motionValue } from "framer-motion";
import { isTouchDevice } from "../utils/platform";

/** How much of the window an on-screen keyboard covers. */
export const keyboard = motionValue(0);
export const useKeyboard = () => useSyncExternalStore((changed) => keyboard.on("change", changed), () => keyboard.get());

/** Less than this is a browser toolbar coming or going. */
const KEYBOARD_MIN = 120;

/**
 * The height above the keyboard. An iPhone that is folded or unfolded says 0 or less for it, and Safari can go on naming
 * the one from before, so it only counts while somebody can type.
 */
function heightLeft({ height }: VisualViewport) {
  const canType = document.activeElement?.matches("input, textarea, iframe, [contenteditable]");
  return canType && height > 0 ? height : window.innerHeight;
}

/** Keeps --app-height at the height left above an on-screen keyboard, and stops the page scrolling behind it. */
export function useAppHeight() {
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!isTouchDevice() || !view) return;
    const root = document.documentElement;
    let frame = 0;
    let height = 0;
    let width = 0;
    let tallest = 0;
    const pin = () => {
      if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
    };
    const update = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (view.width !== width) tallest = 0;
        width = view.width;
        const left = heightLeft(view);
        tallest = Math.max(tallest, left);
        if (left !== height) {
          height = left;
          const covered = tallest - height > KEYBOARD_MIN ? tallest - height : 0;
          keyboard.set(covered);
          root.style.setProperty("--app-height", `${height}px`);
          root.style.setProperty("--keyboard", `${covered}px`);
        }
        pin();
      });
    };
    update();
    view.addEventListener("resize", update);
    view.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", pin);
    for (const name of ["focusin", "focusout", "visibilitychange"]) document.addEventListener(name, update);
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener("resize", update);
      view.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", pin);
      for (const name of ["focusin", "focusout", "visibilitychange"]) document.removeEventListener(name, update);
      keyboard.set(0);
      root.style.removeProperty("--app-height");
      root.style.removeProperty("--keyboard");
    };
  }, []);
}
