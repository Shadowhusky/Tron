import { useEffect, useState } from "react";
import { IPC } from "../constants/ipc";
import { useConfig } from "../contexts/ConfigContext";
import { useLayout } from "../contexts/LayoutContext";
import { useSessionNames, useStatuses } from "../contexts/MachineContext";
import { isElectronApp } from "../utils/platform";

function useFocused() {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const look = () => setFocused(document.hasFocus());
    const stop = new AbortController();
    for (const event of ["focus", "blur"]) window.addEventListener(event, look, { signal: stop.signal });
    return () => stop.abort();
  }, []);
  return focused;
}

/**
 * The window, and the tab in a browser, are called after the session in front. How many others wait for somebody stands
 * before it, and on the icon in the Dock.
 */
export function useAttention() {
  const { activeSessionId } = useLayout();
  const { config } = useConfig();
  const names = useSessionNames();
  const statuses = useStatuses();
  const focused = useFocused();
  const waiting = [...statuses.values()].filter((s) => s.permission && !(focused && s.sessionId === activeSessionId)).length;
  const name = (activeSessionId && names.get(activeSessionId)) || "";
  const badge = config.desktopNotifications === false ? 0 : waiting;

  useEffect(() => {
    document.title = `${waiting ? `(${waiting}) ` : ""}${name ? `${name} — ` : ""}Tron`;
  }, [waiting, name]);
  useEffect(() => {
    if (isElectronApp()) window.electron?.ipcRenderer.send(IPC.APP_WAITING, badge);
  }, [badge]);
}
