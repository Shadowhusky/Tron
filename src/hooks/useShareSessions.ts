import { useEffect, useMemo } from "react";
import { IPC } from "../constants/ipc";
import { useLayout } from "../contexts/LayoutContext";
import { useMachines, useSessionNames, useStatuses } from "../contexts/MachineContext";
import type { AppSession } from "../services/appSessions";
import type { TerminalSession } from "../types";
import { isOverSsh, leaves } from "../utils/machines";
import { isElectronApp } from "../utils/platform";
import { useHandler } from "./useHandler";

const whyAway = ({ manualOnly, signIn, error }: NonNullable<TerminalSession["disconnected"]>) => (signIn ? "Sign in again in the app." : manualOnly ? (error ?? "") : "");

/**
 * Tells the main process what the app's terminals are called and whether an agent in one works or waits, so that
 * signed-in devices can open them elsewhere. Those on another Tron are left out: devices sign in there themselves.
 */
export function useShareSessions() {
  const { tabs, sessions, isHydrated, openFolder, closePane, reconnectSSH } = useLayout();
  const { machineOf } = useMachines();
  const names = useSessionNames();
  const statuses = useStatuses();
  const list = useMemo(() => {
    const terminals = tabs.flatMap((tab) => leaves(tab.root)).filter((pane) => !pane.contentType || pane.contentType === "terminal");
    return JSON.stringify(
      terminals.flatMap(({ sessionId: id }): AppSession[] => {
        const session = sessions.get(id);
        if (!session || session.remoteUrl || session.exited != null) return [];
        const status = statuses.get(id);
        const needsYou = !!status?.permission;
        const { key, name, colour } = machineOf(id);
        return [{
          id, name: names.get(id) || session.title || "Terminal", working: !!status?.active && !needsYou, needsYou,
          ...(isOverSsh(session) && { machine: { key, name, colour } }),
          ...(session.disconnected && { away: whyAway(session.disconnected) }),
        }];
      }),
    );
  }, [tabs, sessions, names, statuses, machineOf]);

  useEffect(() => {
    if (isHydrated && isElectronApp()) window.electron?.ipcRenderer?.send?.(IPC.APP_NAMES, JSON.parse(list));
  }, [isHydrated, list]);

  /** Where a device shows a session, only this window can do these. */
  const grant = useHandler(async ({ n, what, sessionId, cwd }: { n: number; what: "another" | "again" | "close"; sessionId: string; cwd?: string }) => {
    const does = {
      another: async () => ({ id: await openFolder(sessionId, cwd, undefined, "below") }),
      again: () => reconnectSSH(sessionId),
      close: () => closePane(sessionId, true),
    };
    const done = await does[what]().catch((error: Error) => ({ error: error.message }));
    window.electron?.ipcRenderer?.send?.(IPC.APP_WISH_DONE, { n, ...done });
  });
  useEffect(() => window.electron?.ipcRenderer?.on?.(IPC.APP_WISHES, grant), [grant]);
}
