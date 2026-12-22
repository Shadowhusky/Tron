import { useEffect, useMemo } from "react";
import { IPC } from "../constants/ipc";
import { useLayout } from "../contexts/LayoutContext";
import { useSessionNames, useStatuses } from "../contexts/MachineContext";
import { leaves } from "../utils/machines";
import { isElectronApp } from "../utils/platform";

/**
 * Tells the main process what the app's terminals on this computer are called and whether an agent in one works or
 * waits, so that signed-in devices can open them elsewhere. Sessions on other machines are left out: there they would
 * show under this computer's name.
 */
export function useShareSessions() {
  const { tabs, sessions, isHydrated } = useLayout();
  const names = useSessionNames();
  const statuses = useStatuses();
  const list = useMemo(() => {
    const terminals = tabs.flatMap((tab) => leaves(tab.root)).filter((pane) => !pane.contentType || pane.contentType === "terminal");
    return JSON.stringify(
      terminals.flatMap(({ sessionId: id }) => {
        const session = sessions.get(id);
        if (!session || session.sshProfileId || session.remoteUrl || session.exited != null || session.disconnected) return [];
        const status = statuses.get(id);
        const needsYou = !!status?.permission;
        return [{ id, name: names.get(id) || session.title || "Terminal", working: !!status?.active && !needsYou, needsYou }];
      }),
    );
  }, [tabs, sessions, names, statuses]);

  useEffect(() => {
    if (isHydrated && isElectronApp()) window.electron?.ipcRenderer?.send?.(IPC.APP_NAMES, JSON.parse(list));
  }, [isHydrated, list]);
}
