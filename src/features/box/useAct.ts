import { useEffect, useReducer } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import { onMachine } from "../../utils/commandClassifier";
import type { Act } from "./keyState";
import { lookForProgram } from "./programs";
import { firstWord, readAs, runnable } from "./readAs";

const PAUSE = 150;
const nameIn = (text: string) => firstWord(runnable(text));
/** Right after the start a shell needs a moment before it can say anything. */
const LONGEST_WAIT = 5000;

/**
 * What Enter would do with a text. The key shows it and sending uses it, so the two always agree. Which programs
 * there are depends on the computer the session is on.
 */
export function useAct(text: string, choice: Act | null, sessionId: string, machine: string) {
  const { aiBehavior } = useConfig();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const automatic = !choice && aiBehavior.autoDetect;
  const read = (value: string) => onMachine(machine, () => readAs(value));
  const decide = (value: string): Act => choice ?? (automatic ? (read(value) ?? "agent") : "run");

  const unknown = automatic && text.trim() && read(text) === null ? nameIn(text) : "";
  useEffect(() => {
    if (!unknown) return;
    let current = true;
    const timer = setTimeout(() => void lookForProgram(unknown, sessionId, machine).then(() => current && refresh()), PAUSE);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [unknown, sessionId, machine]);

  /** Enter can be faster than the answer to whether there is such a program. Null when nothing has to be found out. */
  const settled = (value: string): Promise<unknown> | null =>
    automatic && read(value) === null
      ? Promise.race([lookForProgram(nameIn(value), sessionId, machine), new Promise((late) => setTimeout(late, LONGEST_WAIT))])
      : null;

  return { act: decide(text), decide, settled };
}
