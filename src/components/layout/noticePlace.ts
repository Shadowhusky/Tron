import { createContext } from "react";

/** In the sidebar they push what is above them up. In the corner they come in from the edge. */
export const WAYS = {
  sidebar: { className: "reveal", initial: { height: 0, opacity: 0 }, animate: { height: "auto", opacity: 1 }, exit: { height: 0, opacity: 0 } },
  corner: { layout: "position", initial: { opacity: 0, x: 28 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: 28 } },
} as const;
export const Place = createContext<keyof typeof WAYS>("corner");
