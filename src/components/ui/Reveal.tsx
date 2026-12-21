import type { ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { spring } from "../../utils/motion";

interface RevealProps {
  open: boolean;
  onOpened?: () => void;
  children: ReactNode;
}

const OPEN = { height: "auto", opacity: 1 };

/** Opens downwards under whatever it follows, so nothing above it moves. */
export function Reveal({ open, onOpened, children }: RevealProps) {
  const still = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className="reveal"
          initial={{ height: 0, opacity: 0 }}
          animate={OPEN}
          exit={{ height: 0, opacity: 0 }}
          transition={still ? { duration: 0 } : spring}
          onAnimationComplete={(to) => to === OPEN && onOpened?.()}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
