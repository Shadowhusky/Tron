import { useState, useSyncExternalStore } from "react";
import { STORAGE_KEYS } from "../../constants/storage";
import { useStatuses } from "../../contexts/MachineContext";
import { appSessions, watchAppSessions } from "../../services/appSessions";
import { isInstalled } from "../../services/calls";
import { memory } from "../../services/memory";
import { isTouchDevice } from "../../utils/platform";
import type { TronNotice } from "../settings/useTronNotices";
import { useCalls } from "./useCalls";

/** Offered once on a phone or tablet: when an agent works, or when Tron has just come onto the home screen. */
export function useCallsOffer(): TronNotice | null {
  const { state, turnOn } = useCalls();
  const [wasOffered, setWasOffered] = useState(() => !!memory.get(STORAGE_KEYS.CALLS_OFFERED));
  const inApp = useSyncExternalStore(watchAppSessions, appSessions);
  const own = useStatuses();
  const isBusy = inApp.some(({ working, needsYou }) => working || needsYou) || [...own.values()].some(({ active, permission }) => active || permission);
  // An agent stops for a moment between two steps, and nothing may vanish under a finger.
  const [isDue, setIsDue] = useState(isInstalled);
  if (isBusy && !isDue) setIsDue(true);
  // Somebody who has seen the way to the home screen is not shown it again.
  if (state === "home" && memory.get(STORAGE_KEYS.HOME_OFFERED) === "shown") return null;
  if (wasOffered || !isTouchDevice() || (state !== "off" && state !== "home") || !isDue) return null;

  const over = () => {
    memory.set(STORAGE_KEYS.CALLS_OFFERED, "1");
    setWasOffered(true);
  };
  const run = () => {
    if (state === "home") window.dispatchEvent(new CustomEvent("tron:homeScreen"));
    else void turnOn();
    over();
  };
  return {
    id: "calls",
    name: "Notifications",
    text: "For when an agent needs you",
    kind: "devices",
    onDismiss: over,
    action: { label: state === "home" ? "Show me how" : "Turn on", run },
  };
}
