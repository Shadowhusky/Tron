import { useLayoutEffect } from "react";
import { isTouchDevice } from "../utils/platform";

/** Keeps --app-height at the height left above an on-screen keyboard, and stops the page scrolling behind it. */
export function useAppHeight() {
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!isTouchDevice() || !view) return;
    const root = document.documentElement;
    let frame = 0;
    let height = 0;
    const pin = () => {
      if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
    };
    const update = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (view.height !== height) {
          height = view.height;
          root.style.setProperty("--app-height", `${height}px`);
        }
        pin();
      });
    };
    update();
    view.addEventListener("resize", update);
    view.addEventListener("scroll", update);
    window.addEventListener("scroll", pin);
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener("resize", update);
      view.removeEventListener("scroll", update);
      window.removeEventListener("scroll", pin);
      root.style.removeProperty("--app-height");
    };
  }, []);
}
