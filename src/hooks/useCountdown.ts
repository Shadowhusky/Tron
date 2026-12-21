import { useSyncExternalStore } from "react";

const everySecond = (redraw: () => void) => {
  const timer = setInterval(redraw, 250);
  return () => clearInterval(timer);
};
const never = () => () => {};

/** Whole seconds until then, or 0 once it is due. */
export const useCountdown = (until = 0) =>
  useSyncExternalStore(until ? everySecond : never, () => Math.max(0, Math.ceil((until - Date.now()) / 1000)));
