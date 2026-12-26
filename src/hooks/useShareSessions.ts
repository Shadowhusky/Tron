import { useEffect, useMemo, useRef, useState } from "react";
import { IPC } from "../constants/ipc";
import { useLayout } from "../contexts/LayoutContext";
import { useMachines, useSessionNames, useStatuses } from "../contexts/MachineContext";
import type { AppSession } from "../services/appSessions";
import { actHere, conversationFor, noDeviceLooks, type Acts } from "../services/conversations";
import type { TerminalSession } from "../types";
import { isOverSsh, leaves } from "../utils/machines";
import { isElectronApp } from "../utils/platform";
import { useHandler } from "./useHandler";

const whyAway = ({ manualOnly, signIn, error }: NonNullable<TerminalSession["disconnected"]>) => (signIn ? "Sign in again in the app." : manualOnly ? (error ?? "") : "");

/** What a device wants of the app. `rest`: none shows that session any more. */
interface Wish {
  n: number;
  what: "new" | "another" | "again" | "close" | "conversation" | "act" | "connect" | "rest";
  /** The one that closes it. */
  device?: string;
  act?: keyof Acts;
  about?: unknown;
  /** The version of the conversation that the device has. */
  since?: number;
}

/**
 * Tells the main process what the app's terminals are called and whether an agent in one works or waits, so that
 * signed-in devices can open them elsewhere, and the computer stays awake until agents are done. Those on another Tron
 * are not in the list: devices sign in there themselves.
 */
export function useShareSessions() {
  const { tabs, sessions, activeSessionId, isHydrated, openForDevice, closePane, reconnectSSH } = useLayout();
  const { machineOf } = useMachines();
  const names = useSessionNames();
  const statuses = useStatuses();
  const terminals = useMemo(() => tabs.flatMap((tab) => leaves(tab.root)).filter((pane) => !pane.contentType || pane.contentType === "terminal"), [tabs]);
  // Whoever has the settings open was in a terminal before.
  const [front, setFront] = useState(activeSessionId);
  if (activeSessionId !== front && terminals.some(({ sessionId }) => sessionId === activeSessionId)) setFront(activeSessionId);
  const told = useMemo(() => {
    const agents = [...statuses.values()].filter(({ active }) => active);
    return JSON.stringify({
      works: agents.some(({ permission }) => !permission),
      asks: agents.some(({ permission }) => permission),
      sessions: terminals.flatMap(({ sessionId: id }): AppSession[] => {
        const session = sessions.get(id);
        if (!session || session.remoteUrl || session.exited != null) return [];
        const status = statuses.get(id);
        const needsYou = !!status?.permission;
        const { key, name, colour } = machineOf(id);
        return [{
          id, name: names.get(id) || session.title || "Terminal", working: !!status?.active && !needsYou, needsYou, ...(needsYou && status.asks && { asks: status.asks }),
          ...(isOverSsh(session) && { machine: { key, name, colour } }),
          ...(session.disconnected && { away: whyAway(session.disconnected) }),
          ...(id === front && { isFront: true }),
          ...(session.from && { from: { name: session.from.name, kind: session.from.kind } }),
        }];
      }),
    });
  }, [terminals, front, sessions, names, statuses, machineOf]);

  const isNew = useRef(true);
  useEffect(() => {
    if (!isHydrated || !isElectronApp()) return;
    window.electron?.ipcRenderer?.send?.(IPC.APP_NAMES, { ...JSON.parse(told), isNew: isNew.current });
    isNew.current = false;
  }, [isHydrated, told]);

  /** Where a device shows a session, only this window can do these. */
  const grant = useHandler(async ({ n, what, device, act, about, since, ...wish }: Wish & Parameters<typeof openForDevice>[0]) => {
    const { sessionId = "" } = wish;
    if (what === "rest") return noDeviceLooks(sessionId);
    const does = {
      new: () => openForDevice(wish),
      another: () => openForDevice(wish),
      again: () => reconnectSSH(sessionId),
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
      connect: () => openForDevice(wish),
