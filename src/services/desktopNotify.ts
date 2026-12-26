import { IPC } from "../constants/ipc";
import { isElectronApp } from "../utils/platform";

// Synced from config by App — AgentStore (not React) can't read ConfigContext.
let enabled = true;

export function setDesktopNotificationsEnabled(on: boolean): void {
  enabled = on;
}

/**
 * OS notification while Tron isn't the focused window — in-app toasts go
 * unseen then. Clicking it brings the session's tab forward.
 */
export function notifyDesktop(title: string, body: string, sessionId: string): void {
  if (!enabled || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (document.hasFocus()) return;
  const n = new Notification(title, { body });
  n.onclick = () => {
    if (isElectronApp()) window.electron?.ipcRenderer?.send(IPC.WINDOW_SHOW, {});
    else window.focus();
    window.dispatchEvent(new CustomEvent("tron:focusSession", { detail: { sessionId } }));
    n.close();
  };
}
