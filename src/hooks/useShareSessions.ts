import { useEffect, useMemo, useRef, useState } from "react";
import { IPC } from "../constants/ipc";
import { useLayout } from "../contexts/LayoutContext";
import { useMachines, useSessionNames, useStatuses } from "../contexts/MachineContext";
import { agentToRead } from "../services/agentActivity";
import type { AppSession } from "../services/appSessions";
import { actHere, conversationFor, noDeviceLooks, type Acts } from "../services/conversations";
import { hasSeen, useNews } from "../services/news";
import type { TerminalSession } from "../types";
import { isOverSsh, leaves } from "../utils/machines";
import { isElectronApp } from "../utils/platform";
import { useHandler } from "./useHandler";

const whyAway = ({ manualOnly, signIn, error }: NonNullable<TerminalSession["disconnected"]>) => (signIn ? "Sign in again in the app." : manualOnly ? (error ?? "") : "");

/** What a device wants of the app. `rest`: none shows that session any more. `seen`: somebody looks at it there. */
interface Wish {
  n: number;
  what: "new" | "another" | "again" | "close" | "conversation" | "act" | "connect" | "rest" | "seen";
  /** The one that closes it. */
  device?: string;
  act?: keyof Acts;
  about?: unknown;
  /** The version of the conversation that the device has. */
  since?: number;
  /** For a session whose folder is away. */
  atHome?: boolean;
}

const LOOK_MS = 1_000;
/**
 * The agents whose words can be read, by session. One that begins gives its session another name, and a device that opens
 * it in that moment has to know. Otherwise nothing tells when one begins or ends, so this looks as well.
 */
function useAgentsToRead(terminals: { sessionId: string }[], names: ReturnType<typeof useSessionNames>): Record<string, string> {
  const [found, setFound] = useState("{}");
  useEffect(() => {
    if (!isElectronApp()) return;
    const look = () => setFound(JSON.stringify(Object.fromEntries(terminals.flatMap(({ sessionId }) => {
      const agent = agentToRead(sessionId);
      return agent ? [[sessionId, agent]] : [];
    }))));
    const first = setTimeout(look);
    const timer = setInterval(look, LOOK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [terminals, names]);
  return useMemo(() => JSON.parse(found), [found]);
}

/**
 * Tells the main process what the app's terminals are called and whether an agent in one works or waits, so that
 * signed-in devices can open them elsewhere, and the computer stays awake until agents are done. Those on another Tron
 * are not in the list: devices sign in there themselves.
 */
export function useShareSessions() {
  const { tabs, sessions, activeSessionId, isHydrated, openForDevice, closePane, reconnectSSH, restartShell } = useLayout();
  const { machineOf } = useMachines();
  const names = useSessionNames();
  const statuses = useStatuses();
  const terminals = useMemo(() => tabs.flatMap((tab) => leaves(tab.root)).filter((pane) => !pane.contentType || pane.contentType === "terminal"), [tabs]);
  const agents = useAgentsToRead(terminals, names);
  const news = useNews();
  // Whoever has the settings open was in a terminal before.
  const [front, setFront] = useState(activeSessionId);
  if (activeSessionId !== front && terminals.some(({ sessionId }) => sessionId === activeSessionId)) setFront(activeSessionId);
  const told = useMemo(() => {
    const busy = [...statuses.values()].filter(({ active }) => active);
    return JSON.stringify({
      works: busy.some(({ permission }) => !permission),
      asks: busy.some(({ permission }) => permission),
      sessions: terminals.flatMap(({ sessionId: id }): AppSession[] => {
        const session = sessions.get(id);
        const { noShell } = session ?? {};
        if (!session || session.remoteUrl || (session.exited != null && !noShell)) return [];
        const status = statuses.get(id);
        const needsYou = !!status?.permission;
        const { key, name, colour } = machineOf(id);
        return [{
          id, name: names.get(id) || session.title || "Terminal", working: !!status?.active && !needsYou, needsYou, ...(needsYou && status.asks && { asks: status.asks }),
          ...(isOverSsh(session) && { machine: { key, name, colour } }),
          ...(session.disconnected && { away: whyAway(session.disconnected) }),
          ...(noShell && { noShell }),
          ...(id === front && { isFront: true }),
          ...(news.has(id) && { isNew: true }),
          ...(agents[id] && { agent: agents[id] }),
          ...(session.from && { from: { name: session.from.name, kind: session.from.kind } }),
          ...(session.attempt && { attempt: session.attempt }),
        }];
      }),
    });
  }, [terminals, front, sessions, names, statuses, agents, news, machineOf]);

  const isNew = useRef(true);
  useEffect(() => {
    if (!isHydrated || !isElectronApp()) return;
    window.electron?.ipcRenderer?.send?.(IPC.APP_NAMES, { ...JSON.parse(told), isNew: isNew.current });
    isNew.current = false;
  }, [isHydrated, told]);

  /** Where a device shows a session, only this window can do these. */
  const grant = useHandler(async ({ n, what, device, act, about, since, atHome, ...wish }: Wish & Parameters<typeof openForDevice>[0]) => {
    const { sessionId = "" } = wish;
    if (what === "rest") return noDeviceLooks(sessionId);
    if (what === "seen") return hasSeen(sessionId);
    const does = {
      new: () => openForDevice(wish),
      another: () => openForDevice(wish),
      connect: () => openForDevice(wish),
      again: () => (sessions.get(sessionId)?.noShell ? restartShell(sessionId, atHome) : reconnectSSH(sessionId)),
      conversation: async () => conversationFor(sessionId, since),
      act: async () => actHere(sessionId, act!, about),
      // It has only let go of one that was not begun there, or that somebody has opened here.
      close: async () => {
        if (sessions.get(sessionId)?.from?.id === device) await closePane(sessionId, true);
      },
    };
    const done = await does[what]().then((value: unknown) => ({ value }), (error: Error) => ({ error: error.message }));
    window.electron?.ipcRenderer?.send?.(IPC.APP_WISH_DONE, { n, ...done });
  });
  useEffect(() => window.electron?.ipcRenderer?.on?.(IPC.APP_WISHES, grant), [grant]);
}
