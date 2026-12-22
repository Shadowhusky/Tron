import { app, screen, type BrowserWindow, type Rectangle } from "electron";
import fs from "fs";
import path from "path";
import { fitted, isPlace, type Place } from "./place";

const NORMAL = { width: 1200, height: 800 };
const SETTLE_MS = 400;

const file = () => path.join(app.getPath("userData"), "window.json");

function last(): Place | null {
  try {
    const place = JSON.parse(fs.readFileSync(file(), "utf-8"));
    return isPlace(place) ? place : null;
  } catch {
    return null;
  }
}

/** Where the window goes: where it was, or in the middle when that screen is gone. */
export function placeForWindow(): { bounds: Partial<Rectangle> & typeof NORMAL; fills: "screen" | "display" | null } {
  const place = last();
  if (!place) return { bounds: NORMAL, fills: null };
  return {
    bounds: fitted(place, screen.getAllDisplays().map((display) => display.workArea), screen.getPrimaryDisplay().workArea),
    fills: place.fullScreen ? "display" : place.maximized ? "screen" : null,
  };
}

/** Keeps where a window is, from now on. */
export function rememberPlace(window: BrowserWindow) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const keep = () => {
    clearTimeout(timer);
    if (window.isDestroyed() || window.isMinimized()) return;
    const place: Place = { ...window.getNormalBounds(), maximized: window.isMaximized(), fullScreen: window.isFullScreen() };
    try {
      fs.writeFileSync(file(), JSON.stringify(place));
    } catch {
      // It opens in the middle the next time.
    }
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(keep, SETTLE_MS);
  };
  window.on("resize", soon);
  window.on("move", soon);
  window.on("close", keep);
}
