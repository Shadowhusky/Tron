import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { spring } from "../../utils/motion";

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

  return (
    <div role="status">
      <AnimatePresence mode="popLayout">
        {toast && (
          <motion.p
            key={toast.id}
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
