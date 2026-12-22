import { useEffect, useReducer } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import type { Act } from "./keyState";
import { rememberProgram } from "../../utils/commandClassifier";
import { firstWord, readAs } from "./readAs";

const PAUSE = 150;

/** What Enter would do with a text. The key shows it and sending uses it, so the two always agree. */
export function useAct(text: string, choice: Act | null) {
  const { aiBehavior } = useConfig();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const automatic = !choice && aiBehavior.autoDetect;
  const decide = (value: string): Act => choice ?? (automatic ? (readAs(value) ?? "agent") : "run");

  const unknown = automatic && text.trim() && readAs(text) === null ? firstWord(text) : "";
  useEffect(() => {
    const look = window.electron?.ipcRenderer?.checkCommand;
    if (!unknown || !look) return;
    let current = true;
    const timer = setTimeout(async () => {
      rememberProgram(unknown, await look(unknown).catch(() => false));
      if (current) refresh();
    }, PAUSE);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [unknown]);

  return { act: decide(text), decide };
}
