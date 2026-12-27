import { useEffect, useRef, useState } from "react";
import { STORAGE_KEYS } from "../constants/storage";
import { useConfig } from "../contexts/ConfigContext";
import { hasOwnPlace, programIn } from "../features/terminal/waiting";
import { runningCommand, runningSince, useRunningCommand } from "../services/blocks";
import { memory, tabMemory } from "../services/memory";
import type { TronConfig } from "../types";
import { isTouchDevice } from "../utils/platform";
import { formatHotkey } from "./useHotkey";
import { useHandler } from "./useHandler";
import { useThere, useWholeHeight } from "./useSheets";

/** So often it is said why the box went. */
const SAID = "tron_box_steps_aside";
const OFTEN_ENOUGH = 2;

/** `keys` is empty when somebody uses them for something else. */
function sayWhy(program: string, keys: string) {
  const times = Number(memory.get(SAID)) || 0;
  if (times >= OFTEN_ENOUGH) return;
  memory.set(SAID, String(times + 1));
  toast(`The box makes room for ${program}. ${keys || "The button at the top right"} brings it back.`);
}
/** A phone lacks keys that such a program needs, and the box has them. */
const isLent = (command: string | null | undefined, stays?: boolean) => !stays && !isTouchDevice() && !!command && hasOwnPlace(command);
/** Whether the box of this session is not there by itself. */
export const isBoxAway = (sessionId: string, { hidePanelInput, boxStays }: TronConfig) => !!hidePanelInput || isLent(runningCommand(sessionId), boxStays);

const toast = (message?: string) => window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));

/**
 * Where the box is. Somebody can put it away, and it steps aside for programs that have a place to type of their own.
 * Away, it comes when it is called or has something to say, over the terminal, and goes again.
 */
export function useBoxPlace(sessionId: string, { active, speaks }: { active: boolean; speaks: boolean }) {
  const { config, hotkeys, updateConfig } = useConfig();
  const command = useRunningCommand(sessionId);
  const lent = isLent(command, config.boxStays);
  const away = !!config.hidePanelInput || lent;
  const [called, setCalled] = useState(false);
  if (called && !away) setCalled(false);
  const hidden = away && !called && !speaks;
  /** Whether the box has gone for a program before. For one that ran already when this pane came it was never there. */
  const hasGone = useRef(false);
  const [openedAt] = useState(Date.now);
  const ranBefore = () => lent && !hasGone.current && (runningSince(sessionId) ?? Infinity) < openedAt;
  const there = useThere(!hidden, ranBefore);

  const explain = useHandler(() => active && !config.hidePanelInput && !ranBefore() && sayWhy(programIn(command ?? "") ?? "it", formatHotkey(hotkeys.goToBox)));
  useEffect(() => {
    if (!lent) return;
    explain();
    hasGone.current = true;
  }, [lent, explain]);

  const whole = useWholeHeight(away, there);
  // The outline of a page that is loaded again begins like this, see index.html.
  useEffect(() => {
    if (active) tabMemory.set(STORAGE_KEYS.BOX_AWAY, whole ? "1" : "");
  }, [active, whole]);

  return {
    /** The person or a program does without it. */
    away,
    /** It made room for a program, only as long as that runs. */
    lent,
    hidden,
    there,
    whole,
    called,
    call: () => {
      setCalled(true);
      if (lent) toast();
    },
    dismiss: () => setCalled(false),
    /** For good, until somebody asks for it again. Over a program it only comes and goes. */
    keep: (on: boolean) => {
      setCalled(on && lent);
      if (on || !lent) updateConfig({ hidePanelInput: !on });
    },
  };
}
