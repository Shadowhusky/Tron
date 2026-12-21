import { useEffect, type RefObject } from "react";
import { isElectronApp } from "../utils/platform";

/** `color-mix()` and friends as the plain hex that the window's own frame needs. */
function toHex(colour: string): string | null {
  const ctx = new OffscreenCanvas(1, 1).getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** The frame, and what shows while the window grows, have the colour of the desk. */
export function useWindowColour(desk: RefObject<HTMLElement | null>, look: string, line: string) {
  useEffect(() => {
    if (!isElectronApp() || !desk.current) return;
    const colour = toHex(getComputedStyle(desk.current).backgroundColor);
    if (colour) window.electron?.ipcRenderer?.send("window.themeChanged", { colour, light: look === "light" });
  }, [desk, look, line]);
}
