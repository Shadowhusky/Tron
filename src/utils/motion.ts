import type { Variants, Transition } from "framer-motion";

// Critically damped, so nothing overshoots.
export const spring: Transition = { type: "spring", bounce: 0, duration: 0.35 };
export const springGentle: Transition = { type: "spring", bounce: 0, duration: 0.45 };

export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export const fadeScale: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  visible: { opacity: 1, scale: 1, transition: { type: "spring", bounce: 0, duration: 0.3 } },
  exit: { opacity: 0, scale: 0.97, transition: { duration: 0.15, ease: "easeIn" } },
};

export const slideDown: Variants = {
  hidden: { opacity: 0, y: -8 },
  visible: { opacity: 1, y: 0, transition: { type: "spring", bounce: 0, duration: 0.3 } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.12, ease: "easeIn" } },
};

export const overlay: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.3 } },
  exit: { opacity: 0, transition: { duration: 0.25 } },
};
