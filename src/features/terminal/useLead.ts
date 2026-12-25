import { useEffect, useEffectEvent } from "react";
import { IPC } from "../../constants/ipc";
import { appSessions } from "../../services/appSessions";
import { isRemoteSession } from "../../services/remote-bridge";
import { onConnectionChange } from "../../services/ws-bridge";
import { isElectronApp } from "../../utils/platform";

/** The app's page counts as visible while something goes on in it, also when it is covered. See electron/awake.ts. */
const isSomebodyHere = () => (isElectronApp() ? document.hasFocus() : !document.hidden);

const send = (channel: string, data: object) => window.electron?.ipcRenderer?.send(channel, data);

/** In a browser: it is one of the app's, where it can be open as well. */
export const isOfApp = (sessionId: string) => !isElectronApp() && appSessions().some(({ id }) => id === sessionId);
/** The terminals of the app can be open on other devices as well. */
const isShared = (sessionId: string) => (isElectronApp() ? !isRemoteSession(sessionId) : isOfApp(sessionId));

/**
 * A terminal has one size, also when several devices show it. It takes that of the screen where somebody is: where it
 * is opened, comes to the front or is clicked. A screen where nobody can see it lets go of it: one that is put away, and
 * a phone that shows something else of the session. See electron/ipc/sizes.ts.
 */
export function useLead(sessionId: string, isInFront: boolean, isSeen: boolean, sizeOf: () => { cols: number; rows: number } | null) {
  const letGo = () => isOfApp(sessionId) && send(IPC.TERMINAL_DRAWN, { id: sessionId, at: null });
  const lead = useEffectEvent(() => {
    const size = isSeen && sizeOf();
    if (!size || !isSomebodyHere()) return;
    if (isShared(sessionId)) send(IPC.TERMINAL_RESIZE, { id: sessionId, ...size });
    // Whoever types leads, and this is somebody who only looks. An agent that is to come back there waits for that.
    send(IPC.TERMINAL_WRITE, { id: sessionId, data: "" });
  });
  const seen = useEffectEvent(() => {
    if (document.hidden || !isSeen) letGo();
    else lead();
  });
  useEffect(() => {
    if (!isInFront) return;
    if (!isSeen) seen();
    const stop = new AbortController();
    const { signal } = stop;
    window.addEventListener("focus", () => lead(), { signal });
    window.addEventListener("tron:terminalReattached", (e) => (e as CustomEvent).detail?.sessionId === sessionId && lead(), { signal });
    window.addEventListener("pointerdown", () => lead(), { signal, capture: true });
    document.addEventListener("visibilitychange", () => seen(), { signal });
    if (isElectronApp()) lead();
    // Tells at once whether it is connected, and again when it comes back.
    const stopWatching = isElectronApp() ? () => {} : onConnectionChange((connected) => void (connected && lead()));
    return () => {
      stop.abort();
      stopWatching();
    };
  }, [isInFront, isSeen, sessionId]);
}
