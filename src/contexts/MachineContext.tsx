import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { IPC } from "../constants/ipc";
import type { LineColour, Tab } from "../types";
import { appSessions, watchAppSessions } from "../services/appSessions";
import { useAgentPrints } from "../services/agentPrints";
import { useChecksWatch } from "../services/checks";
import { useLimitWatch } from "../services/limits";
import { getHostName } from "../services/mode";
import { getRemoteHostName } from "../services/remote-bridge";
import { useAgentStatuses, type AgentStatus } from "../hooks/useAgentStatuses";
import { readAgentName, useAgentNames } from "../services/programSays";
import {
  assignColours,
  groupTabs,
  isHere,
  LOCAL_MACHINE,
  machineKey,
  nameSessions,
  PAGES,
  tabMachineKey,
  type Machine,
} from "../utils/machines";
import { panesOf } from "../utils/closedTabs";
import { isMacOS, isWindows } from "../utils/platform";
import { useConfig } from "./ConfigContext";
import { useLayout } from "./LayoutContext";

export interface MachineGroup extends Machine {
  colour: LineColour;
  tabs: Tab[];
}

interface MachineContextType {
  /** Machines with something open, this computer first, then in the order they were opened. */
  groups: MachineGroup[];
  machineOf: (sessionId: string) => Machine & { colour: LineColour };
  /** The computer that runs Tron. */
  here: { name: string; colour: LineColour };
  /** The colours that were given before: here, or in the app for its machines. */
  given: Record<string, LineColour>;
  setColour: (key: string, colour: LineColour) => void;
}

const MachineContext = createContext<MachineContextType | null>(null);
const StatusContext = createContext<Map<string, AgentStatus>>(new Map());
const NameContext = createContext<Map<string, string>>(new Map());

function localName(): string {
  return getHostName() || (isMacOS() ? "This Mac" : isWindows() ? "This PC" : "This computer");
}

/** What saved machines are called, and the colours that the app has for its own. */
function useProfiles() {
  const [profiles, setProfiles] = useState({ names: new Map<string, string>(), colours: {} as Record<string, LineColour> });
  useEffect(() => {
    const ipc = window.electron?.ipcRenderer;
    if (!ipc) return;
    const load = async () => {
      const [ssh, remote] = await Promise.all(
        ["ssh.profiles.read", "remote.profiles.read"].map((c) => Promise.resolve(ipc.invoke(c)).catch(() => [])),
      );
      const names = new Map<string, string>();
      const colours: Record<string, LineColour> = {};
      for (const p of Array.isArray(ssh) ? ssh : []) {
        const key = machineKey({ sshProfileId: p.id });
        names.set(key, p.name || p.host);
        if (p.colour) colours[key] = p.colour;
      }
      for (const p of Array.isArray(remote) ? remote : []) names.set(machineKey({ remoteUrl: p.url }), p.name);
      setProfiles({ names, colours });
    };
    void load();
    const events = ["tron:ssh-profiles-changed", "tron:remote-profiles-changed"];
    events.forEach((e) => window.addEventListener(e, load));
    // On another screen, or by connecting.
    const stop = ipc.on(IPC.SSH_PROFILES_CHANGED, () => window.dispatchEvent(new Event("tron:ssh-profiles-changed")));
    return () => {
      events.forEach((e) => window.removeEventListener(e, load));
      stop?.();
    };
  }, []);
  return profiles;
}

const sameNames = (a: Map<string, string>, b: Map<string, string>) =>
  a.size === b.size && [...a].every(([id, name]) => b.get(id) === name);

const StatusProvider: React.FC<{ groups: MachineGroup[]; children: React.ReactNode }> = ({ groups, children }) => {
  const { sessions, closed } = useLayout();
  const statuses = useAgentStatuses();
  const byId = useMemo(() => new Map(statuses.map((s) => [s.sessionId, s])), [statuses]);
  const open = useMemo(() => [...sessions.keys()], [sessions]);
  const works = useMemo(() => statuses.flatMap(({ sessionId, active, permission }) => (active && !permission ? [sessionId] : [])), [statuses]);
  useLimitWatch(open, works);
  const { config } = useConfig();
  const pushes = useMemo(() => (config.followChecks === false ? [] : [...sessions.values()].filter((one) => isHere(one) && !one.inApp).map(({ id }) => id)), [sessions, config.followChecks]);
  useChecksWatch(pushes, works);
  useAgentPrints();
  useAgentNames();
  const inApp = useSyncExternalStore(watchAppSessions, appSessions);
  const latest = nameSessions(groups, sessions, readAgentName, (id) => inApp.find((one) => one.id === id)?.name);
  const [names, setNames] = useState(latest);
  // What was just closed keeps the name it had.
  for (const { sessionId } of closed.flatMap(panesOf)) latest.set(sessionId, names.get(sessionId) ?? "");
  if (!sameNames(names, latest)) setNames(latest);
  return (
    <NameContext.Provider value={names}>
      <StatusContext.Provider value={byId}>{children}</StatusContext.Provider>
    </NameContext.Provider>
  );
};

export const MachineProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { tabs, sessions } = useLayout();
  const { config, updateConfig, isLoaded } = useConfig();
  const { names: profileNames, colours: lent } = useProfiles();

  /** Where the app is connected. They are called there what they are called here. */
  const inApp = useMemo(() => new Map([...sessions.values()].flatMap(({ inApp }) => (inApp?.machine ? [[inApp.machine.key, inApp.machine] as const] : []))), [sessions]);

  const machines = useMemo(() => {
    const found = new Map<string, Machine>();
    const add = (key: string, fallback: string) => {
      if (found.has(key)) return;
      const kind = key === LOCAL_MACHINE ? "local" : key === PAGES ? "pages" : key.startsWith("ssh:") ? "ssh" : "remote";
      const name = kind === "local" ? localName() : kind === "pages" ? "Pages" : inApp.get(key)?.name || profileNames.get(key) || getRemoteHostName(key.replace(/^remote:/, "")) || fallback;
      found.set(key, { key, name, kind });
    };
    for (const tab of tabs) {
      const key = tabMachineKey(tab, sessions);
      add(key, tab.title);
    }
    for (const session of sessions.values()) add(machineKey(session), session.title);
    return found;
  }, [tabs, sessions, profileNames, inApp]);

  const given = useMemo(
    () => ({ ...lent, ...Object.fromEntries([...inApp].map(([key, { colour }]) => [key, colour])), ...config.machineColours }),
    [lent, inApp, config.machineColours],
  );
  const colours = useMemo(() => assignColours([...machines.values()], given), [machines, given]);

  useEffect(() => {
    if (!isLoaded) return;
    const saved = config.machineColours ?? {};
    const known = [...machines.values()].filter((m) => (m.kind === "ssh" || m.kind === "remote") && !inApp.has(m.key));
    if (known.every((m) => saved[m.key])) return;
    updateConfig({ machineColours: { ...saved, ...Object.fromEntries(known.map((m) => [m.key, colours[m.key]])) } });
  }, [isLoaded, machines, inApp, colours, config.machineColours, updateConfig]);

  const groups = useMemo(
    () =>
      groupTabs(tabs, sessions).map((g) => ({ ...machines.get(g.key)!, colour: colours[g.key], tabs: g.tabs })),
    [tabs, sessions, machines, colours],
  );

  const machineOf = useCallback(
    (sessionId: string) => {
      const key = machineKey(sessions.get(sessionId));
      const machine = machines.get(key) ?? { key, name: localName(), kind: "local" as const };
      return { ...machine, colour: colours[key] ?? "green" };
    },
    [sessions, machines, colours],
  );

  const setColour = useCallback(
    (key: string, colour: LineColour) => updateConfig({ machineColours: { ...config.machineColours, [key]: colour } }),
    [config.machineColours, updateConfig],
  );

  const here = useMemo(() => ({ name: localName(), colour: colours[LOCAL_MACHINE] ?? "green" }), [colours]);
  const value = useMemo(() => ({ groups, machineOf, setColour, here, given }), [groups, machineOf, setColour, here, given]);
  return (
    <MachineContext.Provider value={value}>
      <StatusProvider groups={groups}>{children}</StatusProvider>
    </MachineContext.Provider>
  );
};

export const useMachines = () => {
  const context = useContext(MachineContext);
  if (!context) throw new Error("useMachines must be used within MachineProvider");
  return context;
};

/** Live agent activity by session. Updates often, so read it only where it is drawn. */
export const useStatuses = () => useContext(StatusContext);

/** What to call each session, everywhere it is shown. */
export const useSessionNames = () => useContext(NameContext);
