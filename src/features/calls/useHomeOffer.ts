import { useSyncExternalStore } from "react";
import { STORAGE_KEYS } from "../../constants/storage";
import { installHere, isInstalled } from "../../services/calls";
import { memory } from "../../services/memory";
import { isElectronApp, isTouchDevice } from "../../utils/platform";
import type { TronNotice } from "../settings/useTronNotices";

const watchers = new Set<() => void>();
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};
const isOpen = () => !isElectronApp() && isTouchDevice() && !isInstalled() && !memory.get(STORAGE_KEYS.HOME_OFFERED);
const over = (how: "shown" | "no") => {
  memory.set(STORAGE_KEYS.HOME_OFFERED, how);
  watchers.forEach((watcher) => watcher());
};

const OFFER: TronNotice = {
  id: "home-screen",
  name: "Add to Home Screen",
  text: "Full screen, one tap away",
  kind: "devices",
  onDismiss: () => over("no"),
  action: {
    label: "Add",
    run: () => {
      if (!installHere()) window.dispatchEvent(new CustomEvent("tron:homeScreen"));
      over("shown");
    },
  },
};

/** Offered once in the browser of a phone or tablet, where bars take the room and a tab gets lost. */
export const useHomeOffer = () => (useSyncExternalStore(watch, isOpen) ? OFFER : null);
