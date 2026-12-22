import { useCallback, useEffect } from "react";
import { IPC } from "../constants/ipc";
import { useConfig } from "../contexts/ConfigContext";
import { isElectronApp } from "../utils/platform";
import { useHotkey } from "./useHotkey";

/** How big everything can be. 1 is as designed. */
export const SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** The place of a size on that scale. */
export const placeOf = (size: number) => SIZES.reduce((best, one, i) => (Math.abs(one - size) < Math.abs(SIZES[best] - size) ? i : best), 0);

/** The size of everything in the window, with its keys. A browser has a zoom of its own, and keeps the keys for it. */
export function useSize() {
  const { config, isLoaded, updateConfig } = useConfig();
  const size = config.size ?? 1;
  const mine = isElectronApp();
  const step = useCallback(
    (by: number) => {
      const next = by ? SIZES[Math.max(0, Math.min(placeOf(size) + by, SIZES.length - 1))] : 1;
      updateConfig({ size: next === 1 ? undefined : next });
    },
    [size, updateConfig],
  );
  useHotkey(mine ? "bigger" : "", () => step(1), [step]);
  useHotkey(mine ? "smaller" : "", () => step(-1), [step]);
  useHotkey(mine ? "normalSize" : "", () => step(0), [step]);
  useEffect(() => {
    // The window opens in the right size by itself. Before the settings are read this would set it back for a moment.
    if (!mine || !isLoaded) return;
    window.electron.ipcRenderer.send(IPC.WINDOW_SIZE, size);
    return window.electron.ipcRenderer.on(IPC.MENU_SIZE, step);
  }, [mine, isLoaded, size, step]);
}
