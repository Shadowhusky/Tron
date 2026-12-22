import { useEffect } from "react";
import { IPC } from "../../constants/ipc";
import { useHandler } from "../../hooks/useHandler";

const EVENTS = ["tron:agentStep", "tron:changes", "focus"];

/**
 * Calls `look` when somebody else may have changed a file: a terminal near it printed something, a step or a
 * request of an agent is over, or the window is back. What prints without a pause has it look once in `wait` ms.
 */
export function useOutside(on: boolean, isNear: (sessionId: string) => boolean, wait: number, look: () => void) {
  const run = useHandler(look);
  const near = useHandler(isNear);
  useEffect(() => {
    if (!on) return;
    run();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        run();
      }, wait);
    };
    const now = () => run();
    for (const event of EVENTS) window.addEventListener(event, now);
    const stop = window.electron?.ipcRenderer.on(IPC.TERMINAL_INCOMING_DATA, (message: { id?: string }) => {
      if (message?.id && near(message.id)) soon();
    });
    return () => {
      clearTimeout(timer);
      for (const event of EVENTS) window.removeEventListener(event, now);
      stop?.();
    };
  }, [on, wait, run, near]);
}
