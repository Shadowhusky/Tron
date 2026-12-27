import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { spring } from "../../utils/motion";
import { topOfToast } from "./toastPlace";

/** Puts it above the boxes on the screen, from its usual place. */
function place(toast: HTMLElement) {
  const { offsetTop, offsetLeft, offsetWidth, offsetHeight, offsetParent } = toast;
  const app = offsetParent!.getBoundingClientRect();
  const [left, top] = [app.left + offsetLeft, app.top + offsetTop];
  const usual = { left, top, right: left + offsetWidth, bottom: top + offsetHeight };
  const boxes = [...document.querySelectorAll(".box")].filter((box) => box.checkVisibility({ visibilityProperty: true })).map((box) => box.getBoundingClientRect());
  toast.style.translate = `0 ${topOfToast(usual, boxes) - top}px`;
}

/** Shows the latest `tron:toast` message for a few seconds. One without a message takes it away. */
export function Toast() {
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);

  useEffect(() => {
    let timer = 0;
    let id = 0;
    const onToast = (e: Event) => {
      const message = (e as CustomEvent).detail?.message;
      clearTimeout(timer);
      if (!message) return setToast(null);
      setToast({ id: ++id, message });
      timer = window.setTimeout(() => setToast(null), 4000);
    };
    window.addEventListener("tron:toast", onToast);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("tron:toast", onToast);
    };
  }, []);

  const shown = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!toast) return;
    let frame = 0;
    const follow = () => {
      if (shown.current?.offsetParent) place(shown.current);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [toast]);

  return (
    <div role="status">
      <AnimatePresence mode="popLayout">
        {toast && (
          <motion.p
            key={toast.id}
            ref={shown}
            className="toast"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.14 } }}
            transition={spring}
          >
            {toast.message}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
