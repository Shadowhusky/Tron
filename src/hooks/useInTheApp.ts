import { useSyncExternalStore } from "react";
import { useLayout } from "../contexts/LayoutContext";
import { useMachines } from "../contexts/MachineContext";
import { appSessions, watchAppSessions, type AppSession } from "../services/appSessions";
import type { AppMachine } from "../types";
import { LOCAL_MACHINE } from "../utils/machines";

export type OpenInTheApp = Pick<AppMachine, "name" | "colour"> & { list: AppSession[] };

/** What is open in the app on the computer that this page comes from and not here, by the machine that it is on. */
export function useInTheApp() {
  const all = useSyncExternalStore(watchAppSessions, appSessions);
  const { sessions } = useLayout();
  const { here } = useMachines();
  const machines = new Map<string, OpenInTheApp>();
  for (const session of all) {
    if (sessions.has(session.id)) continue;
    const { key, name, colour } = session.machine ?? { key: LOCAL_MACHINE, ...here };
    machines.set(key, { name, colour, list: [...(machines.get(key)?.list ?? []), session] });
  }
  return machines;
}
