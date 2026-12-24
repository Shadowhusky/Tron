import { useEffect } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { useHandler } from "../../hooks/useHandler";
import { appSessions, watchAppSessions } from "../../services/appSessions";
import { onCalled } from "../../services/calls";
import { isElectronApp } from "../../utils/platform";

/** The list of what is open in the app comes a moment after the page. */
const PATIENCE = 8_000;

const listed = (session: string) =>
  new Promise<boolean>((resolve) => {
    const isThere = () => appSessions().some(({ id }) => id === session);
    const done = (found: boolean) => (clearTimeout(timer), stop(), resolve(found));
    const timer = setTimeout(() => done(false), PATIENCE);
    const stop = watchAppSessions(() => isThere() && done(true));
    if (isThere()) done(true);
  });

/** A press on a notification brings the session that it is about to the front. */
export function useCalled(isReady: boolean, before: () => void) {
  const { sessions, revealSession, openAppSession } = useLayout();
  const open = useHandler(async (session: string) => {
    before();
    if (sessions.has(session)) revealSession(session);
    else if (await listed(session)) await openAppSession(session);
    else window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "That session is closed." } }));
  });
  useEffect(() => (isReady && !isElectronApp() ? onCalled((session) => void open(session)) : undefined), [isReady, open]);
}
