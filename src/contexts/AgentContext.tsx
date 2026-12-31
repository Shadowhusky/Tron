import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useSyncExternalStore,
  useMemo,
} from "react";
import type { AgentStep, ApprovalKind, AttachedImage, CliSession } from "../types";
import type { Conversation } from "../utils/conversation";
import { IPC } from "../constants/ipc";
import { threadAfterStop } from "../utils/threadAfterStop";
import { notifyDesktop } from "../services/desktopNotify";
import { askLastSaid } from "../services/lastSaid";
import { addNews } from "../services/news";
import { whole } from "../services/conversationPictures";
import { actInApp } from "../services/conversations";
import { savedSessions } from "../services/savedSessions";
import { createSaver } from "../utils/saver";
import { readRequest } from "../features/agent/threadModel";
import type { BlockedKind } from "../features/terminal/programStatus";
import type { Followed } from "../../shared/checks.cjs";

/** What a program in a terminal waits for. Without more to go by it is a permission. */
const WAITS: Record<BlockedKind, string> = { permission: "needs your approval", question: "has a question", auth: "needs you to sign in" };

/** False when the user is in another app — then even visible panes count as unseen. */
const appFocused = () => typeof document !== "undefined" && document.hasFocus();

interface AgentState {
  agentThread: AgentStep[];
  isAgentRunning: boolean;
  isThinking: boolean;
  pendingCommand: string | null;
  pendingKind?: ApprovalKind;
  /** The name of the terminal that it is about, where there are several. */
  pendingPlace?: string;
  permissionResolve: ((allowed: boolean) => void) | null;
  alwaysAllowSession: boolean;
  isOverlayVisible: boolean;
  thinkingEnabled: boolean;
  /** Draft input text preserved across tab switches. */
  draftInput?: string;
  /** Which element had focus last: the box or the terminal. */
  focusTarget?: "input" | "terminal";
  /** Persisted scroll position (scrollTop px) for the agent panel. */
  scrollPosition?: number;
  /** Claude Code / Codex conversation this pane continues on follow-ups. */
  cliSession?: CliSession;
  /** On a device: the app has this conversation and runs the agent. What stands above follows it. */
  mirror?: Conversation;
}

const defaultState: AgentState = {
  agentThread: [],
  isAgentRunning: false,
  isThinking: false,
  pendingCommand: null,
  permissionResolve: null,
  alwaysAllowSession: false,
  isOverlayVisible: false,
  thinkingEnabled: true,
};

export type NoticeKind = "done" | "failed" | "waiting";

export interface CrossTabNotification {
  id: number;
  sessionId: string;
  kind: NoticeKind;
  message: string;
}

export class AgentStore {
  private states = new Map<string, AgentState>();
  private listeners = new Set<(sessionId: string | null) => void>();
  private abortControllers = new Map<string, AbortController>();
  public notifications: CrossTabNotification[] = [];
  private notifId = 0;
  /** What is on disk of each session, and the sessions that may differ from it. */
  private saved = new Map<string, AgentState>();
  private touched = new Set<string>();
  private closed = new Set<string>();
  /** Sessions with a place on screen. Unknown until the layout is back. */
  private known?: Set<string>;
  private silent = new Set<string>();
  public activeSessionIdsForNotifs = new Set<string>();
  private notificationListeners = new Set<() => void>();

  // Unique ID for identity checks across lazy-loaded chunks
  readonly storeId = Math.random().toString(36).slice(2, 8);

  constructor() {
    // Long-command completion toasts (iTerm2-style): the blocks store fires
    // this for any shell command that ran ≥15s. Only surface it when the user
    // couldn't see it finish — session hidden (other tab) or app unfocused.
    if (typeof window !== "undefined") {
      window.addEventListener("tron:commandFinished", (e: Event) => {
        const d = (e as CustomEvent).detail as
          | { sessionId: string; command: string; exitCode: number; durationMs: number }
          | undefined;
        // An agent says itself when it is done.
        if (!d || this.states.get(d.sessionId)?.isAgentRunning) return;
        if (this.isSeen(d.sessionId)) return;
        const secs = Math.round(d.durationMs / 1000);
        const took = secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
        const command = d.command.slice(0, 60);
        if (d.exitCode === 0) this.pushNotification(d.sessionId, "done", `${command} finished in ${took}`);
        else this.pushNotification(d.sessionId, "failed", `${command} failed after ${took}`);
      });
      // Claude Code / Codex panes (detected by the status-bar bridge).
      window.addEventListener("tron:externalAgent", (e: Event) => {
        const d = (e as CustomEvent).detail as
          | { sessionId: string; kind: "finished" | "needs-approval"; label: string; waitsFor?: BlockedKind; asks?: string }
          | undefined;
        if (!d) return;
        if (this.isSeen(d.sessionId)) return;
        if (d.kind === "needs-approval" && d.asks) this.pushNotification(d.sessionId, "waiting", d.asks, d.label);
        else if (d.kind === "needs-approval") this.pushNotification(d.sessionId, "waiting", `${d.label} ${WAITS[d.waitsFor ?? "permission"]}`);
        else void askLastSaid(d.sessionId).then((said) => {
          if (!this.isSeen(d.sessionId)) this.pushNotification(d.sessionId, "done", (!said?.isAsked && said?.text) || `${d.label} finished`, d.label);
        });
      });
      window.addEventListener("tron:checks", (e: Event) => {
        const { sessionId, says, failed } = (e as CustomEvent<Followed>).detail;
        if (this.isSeen(sessionId)) return;
        if (!failed.length) return this.pushNotification(sessionId, "done", says);
        // What can be done about it stands in a notice that stays.
        addNews(sessionId);
        notifyDesktop("Tron", says, sessionId);
      });
      window.addEventListener("tron:programCalls", (e: Event) => {
        const { sessionId, message } = (e as CustomEvent).detail as { sessionId: string; message: string };
        if (!this.isSeen(sessionId)) this.pushNotification(sessionId, "done", message);
      });
      window.addEventListener("tron:programAsks", (e: Event) => {
        const { sessionId, program, secret } = (e as CustomEvent).detail as { sessionId: string; program: string; secret: boolean };
        // The agent answers for itself, except where only a person can.
        if (this.isSeen(sessionId) || (this.states.get(sessionId)?.isAgentRunning && !secret)) return;
        this.pushNotification(sessionId, "waiting", `${program} ${secret ? "asks for a password" : "has a question"}`);
      });
    }
  }

  /** On screen, in the app the person uses now. */
  isSeen = (sessionId: string) => this.activeSessionIdsForNotifs.has(sessionId) && appFocused();

  /** Add a cross-tab toast notification (auto-dismisses). `name` heads the one of the system, where nothing else tells the session. */
  pushNotification = (sessionId: string, kind: NoticeKind, message: string, name = "Tron") => {
    if (this.silent.has(sessionId)) return;
    if (kind !== "waiting") addNews(sessionId);
    const id = ++this.notifId;
    this.notifications = [...this.notifications, { id, sessionId, kind, message }];
    this.notifyNotifications();
    notifyDesktop(name, message, sessionId);
    setTimeout(() => this.dismissNotification(id), 8000);
  };

  getSnapshot = () => this.states;

  /** Sessions that were closed have nothing more to say. */
  silence = (sessionIds: string[]) => {
    this.silent = new Set(sessionIds);
    this.notifications = this.notifications.filter((n) => !this.silent.has(n.sessionId));
    this.notifyNotifications();
  };

  getSessionSnapshot = (sessionId: string) => {
    return this.states.get(sessionId) || defaultState;
  }

  subscribeToSession = (sessionId: string) => (listener: () => void) => {
    const matchAll = sessionId === "";
    const wrapped = (changedId: string | null) => {
      if (matchAll || changedId === null || changedId === sessionId) {
        listener();
      }
    };
    this.listeners.add(wrapped);
    return () => { this.listeners.delete(wrapped); };
  }

  subscribeToNotifications = (listener: () => void) => {
    this.notificationListeners.add(listener);
    return () => { this.notificationListeners.delete(listener); };
  }

  private notify(sessionId: string | null) {
    if (sessionId) this.touched.add(sessionId);
    for (const listener of this.listeners) {
      listener(sessionId);
    }
  }

  private notifyNotifications() {
    for (const listener of this.notificationListeners) {
      listener();
    }
  }

  /** What was on disk. Whatever has happened since then is newer. */
  setInitialStates(states: Map<string, AgentState>) {
    this.saved = new Map(states);
    this.states = new Map([...states, ...this.states]);
    this.dropUnknown([...states.keys()]);
    this.notify(null);
  }

  /** Conversations of sessions that no longer exist go, also those that are read later. */
  keepOnly = (sessionIds: string[]) => {
    this.known = new Set(sessionIds);
    this.dropUnknown([...this.states.keys()]);
  };

  private dropUnknown(sessionIds: string[]) {
    for (const id of sessionIds) if (this.known && !this.known.has(id)) this.resetSession(id);
  }

  /** The sessions whose saved copy is out of date, with their state now. Undefined means the session is gone. */
  unsaved = () => {
    const changed = new Map<string, AgentState | undefined>();
    for (const id of this.touched) {
      const now = this.states.get(id);
      const before = this.saved.get(id);
      if (now !== before && !(now && before && KEPT.every((key) => now[key] === before[key] || (key === "agentThread" && now.mirror)))) changed.set(id, now);
      else this.touched.delete(id);
    }
    return changed;
  };

  markSaved = (written: Map<string, AgentState | undefined>) => {
    for (const [id, state] of written) {
      if (state) this.saved.set(id, state);
      else this.saved.delete(id);
    }
  };

  /** For good: what still arrives for a closed session is dropped. */
  forgetSession = (sessionId: string) => {
    this.closed.add(sessionId);
    if (this.states.has(sessionId)) this.resetSession(sessionId);
    if (!this.notifications.some((n) => n.sessionId === sessionId)) return;
    this.notifications = this.notifications.filter((n) => n.sessionId !== sessionId);
    this.notifyNotifications();
  };

  /** A device can open a session of the app again that it has let go. */
  openAgain = (sessionId: string) => void this.closed.delete(sessionId);

  /** A machine that could not keep the id of its session gave it another one. */
  moveSession = (from: string, to: string) => {
    const state = this.states.get(from);
    if (state) this.states = new Map(this.states).set(to, state);
    this.notify(to);
    this.forgetSession(from);
  };

  updateState = (sessionId: string, updates: Partial<AgentState> | ((prev: AgentState) => Partial<AgentState>)) => {
    if (this.closed.has(sessionId)) return;
    const current = this.states.get(sessionId) || defaultState;
    const changes = typeof updates === "function" ? updates(current) : updates;

    const keys = Object.keys(changes) as (keyof AgentState)[];
    if (keys.every((k) => current[k] === changes[k])) return;

    const next = { ...current, ...changes };
    const nextStates = new Map(this.states);
    nextStates.set(sessionId, next);
    this.states = nextStates;

    // Notification logic
    if (current.isAgentRunning && !next.isAgentRunning && !this.isSeen(sessionId)) {
      const last = next.agentThread[next.agentThread.length - 1];
      const said = last?.output.slice(0, 80);
      if (last?.step === "stopped") this.pushNotification(sessionId, "done", "The agent was stopped");
      else if (last?.step === "error") this.pushNotification(sessionId, "failed", said || "The agent ran into an error");
      else this.pushNotification(sessionId, "done", (last?.step === "done" || last?.step === "success") && said ? said : "The agent finished");
    }
    this.notify(sessionId);
  }

  /** The conversation is the app's, and this is how it stands there. */
  follow = (sessionId: string, mirror: Conversation) =>
    this.updateState(sessionId, {
      mirror,
      // Whoever comes for the first time sees what the computer shows.
      ...(!this.states.has(sessionId) && { isOverlayVisible: mirror.open }),
      agentThread: mirror.thread,
      isAgentRunning: mirror.running,
      isThinking: mirror.thinking,
      pendingCommand: mirror.pending?.command ?? null,
      pendingKind: mirror.pending?.kind,
      pendingPlace: mirror.pending?.place,
      alwaysAllowSession: mirror.always,
      thinkingEnabled: mirror.thinks,
    });

  setAgentThread = (sessionId: string, threadOrUpdater: AgentStep[] | ((prev: AgentStep[]) => AgentStep[])) => {
    const current = this.states.get(sessionId) || defaultState;
    const newThread = typeof threadOrUpdater === "function" ? threadOrUpdater(current.agentThread) : threadOrUpdater;
    // Clearing the thread starts a fresh CLI conversation too.
    this.updateState(sessionId, newThread.length === 0 ? { agentThread: newThread, cliSession: undefined } : { agentThread: newThread });
  }

  registerAbortController = (sessionId: string, controller: AbortController) => {
    const existing = this.abortControllers.get(sessionId);
    if (existing) {
      existing.abort();
    }
    this.abortControllers.set(sessionId, controller);
  }

  /** Gives back what was asked: to the box here, or to the device where somebody has stopped it. */
  stopAgent = (sessionId: string, onDevice = false): { prompt: string; images: AttachedImage[] } | undefined => {
    // Nothing running → nothing to stop. Without this, a stray call (e.g. the
    // command palette's Stop Agent on an idle session) would append a spurious
    // "Stopped" step, force the overlay open, and broadcast the PREVIOUS
    // task's prompt back into the input box.
    if (!this.states.get(sessionId)?.isAgentRunning) return;
    if (this.states.get(sessionId)?.mirror) {
      actInApp(sessionId, "stop")
        .then(async (back) => back && this.giveBack(sessionId, { ...back, images: await Promise.all(back.images.map((image) => whole(sessionId, image))) }))
        .catch(() => {});
      return;
    }
    const controller = this.abortControllers.get(sessionId);
    if (controller) {
      controller.abort();
      this.abortControllers.delete(sessionId);
    }

    const current = this.states.get(sessionId) || defaultState;
    if (current.permissionResolve) {
      current.permissionResolve(false);
    }

    // What was asked goes back to the box.
    const { prompt, along } = readRequest(current.agentThread.filter((s) => s.step === "separator").at(-1));

    this.updateState(sessionId, {
      isAgentRunning: false,
      isThinking: false,
      pendingCommand: null,
      permissionResolve: null,
      isOverlayVisible: true,
      agentThread: threadAfterStop(current.agentThread),
    });

    // Notify external trackers (AgentStatusBar) that the agent stopped.
    // Without this, useTronAgentBridge's agentRunning ref retains the sessionId
    // and reconcile() incorrectly shows the session as an active external agent.

    const back = { prompt, images: along.images };
    this.giveBack(sessionId, onDevice ? { prompt: "", images: [] } : back);
    return back;
  }

  /** Offers the unfinished prompt to the box, and pauses the queue, so that a stop does not start the next one. */
  private giveBack(sessionId: string, detail: { prompt: string; images: AttachedImage[] }) {
    window.dispatchEvent(new CustomEvent("tron:agentManuallyStopped", { detail: { sessionId, ...detail } }));
  }

  /** Those that run in this page. An agent in the app goes on without it. */
  stopAllAgents = () => {
    for (const [sessionId, state] of this.states) {
      if (state.isAgentRunning && !state.mirror) {
        this.stopAgent(sessionId);
      }
    }
  }

  isWorking = () => [...this.states.values()].some((state) => state.isAgentRunning && !state.mirror);

  resetSession = (sessionId: string) => {
    const nextStates = new Map(this.states);
    nextStates.delete(sessionId);
    this.states = nextStates;

    const controller = this.abortControllers.get(sessionId);
    if (controller) {
      controller.abort();
      this.abortControllers.delete(sessionId);
    }
    this.notify(sessionId);
  }

  /** Extract persistable agent state for saving a tab snapshot. */
  getSessionPersistable = (sessionId: string): {
    agentThread: AgentStep[];
    draftInput?: string;
    thinkingEnabled?: boolean;
    scrollPosition?: number;
  } | null => {
    const state = this.states.get(sessionId);
    if (!state || state.agentThread.length === 0) return null;
    return {
      agentThread: state.agentThread.filter(s => s.step !== "thinking"),
      draftInput: state.draftInput,
      thinkingEnabled: state.thinkingEnabled,
      scrollPosition: state.scrollPosition,
    };
  }

  /** Restore agent state into a new session (from a sync tab). */
  restoreSession = (sessionId: string, data: {
    agentThread: AgentStep[];
    overlayHeight?: number;
    draftInput?: string;
    thinkingEnabled?: boolean;
    scrollPosition?: number;
  }) => {
    const nextStates = new Map(this.states);
    const agentThread = readable(data.agentThread);
    nextStates.set(sessionId, {
      ...defaultState,
      agentThread,
      isOverlayVisible: agentThread.length > 0,
      draftInput: data.draftInput,
      thinkingEnabled: data.thinkingEnabled ?? defaultState.thinkingEnabled,
      scrollPosition: data.scrollPosition,
    });
    this.states = nextStates;
    this.notify(sessionId);
  }

  dismissNotification = (id: number) => {
    this.notifications = this.notifications.filter((n) => n.id !== id);
    this.notifyNotifications();
  }
}

const AgentContext = createContext<AgentStore | null>(null);

const KEPT = ["agentThread", "draftInput", "thinkingEnabled", "scrollPosition", "isOverlayVisible", "cliSession"] as const;
type PersistedSession = Partial<Pick<AgentState, (typeof KEPT)[number]>>;

/** Null when there is nothing worth keeping. */
const persisted = (state: AgentState | undefined): PersistedSession | null =>
  state && (state.agentThread.length > 0 || state.draftInput)
    ? {
        // What the app has comes from there again.
        agentThread: state.mirror ? [] : state.agentThread.filter((s) => s.step !== "thinking" && s.step !== "streaming"),
        draftInput: state.draftInput || undefined,
        thinkingEnabled: state.thinkingEnabled,
        scrollPosition: state.scrollPosition,
        isOverlayVisible: state.isOverlayVisible,
        cliSession: state.cliSession,
      }
    : null;

/** Files outlive versions and can be damaged, so only the steps that can be read come back. */
const readable = (steps: unknown): AgentStep[] =>
  Array.isArray(steps) ? steps.filter((s) => typeof s?.step === "string" && typeof s.output === "string") : [];

function parsePersistedData(parsed: Record<string, PersistedSession>): Map<string, AgentState> {
  const map = new Map<string, AgentState>();
  const transientSteps = new Set(["thinking", "streaming", "executing"]);

  for (const [id, data] of Object.entries(parsed)) {
    const thread = readable(data?.agentThread);
    const hasThread = thread.length > 0;
    const hasDraft = !!data?.draftInput;

    if (hasThread || hasDraft || typeof data?.isOverlayVisible === "boolean") {
      let wasInterrupted = false;
      const cleanedThread = thread.filter((s) => {
        if (transientSteps.has(s.step)) {
          wasInterrupted = true;
          return false;
        }
        return true;
      });

      if (wasInterrupted && cleanedThread.length > 0) {
        cleanedThread.push({
          step: "stopped",
          output: "Aborted (page was refreshed)",
        });
      }

      map.set(id, {
        ...defaultState,
        agentThread: cleanedThread,
        // Use persisted visibility if available; only fall back to "has thread" for old data
        isOverlayVisible: typeof data.isOverlayVisible === "boolean" ? data.isOverlayVisible : cleanedThread.length > 0,
        draftInput: data.draftInput,
        thinkingEnabled: data.thinkingEnabled ?? defaultState.thinkingEnabled,
        scrollPosition: data.scrollPosition,
        cliSession: data.cliSession,
      });
    }
  }
  return map;
}

async function save(store: AgentStore): Promise<boolean> {
  const changed = store.unsaved();
  if (!changed.size) return true;
  const patch = Object.fromEntries([...changed].map(([id, state]) => [id, persisted(state)]));
  const written = await window.electron?.ipcRenderer?.writeSessions?.({ _agentPatch: patch });
  if (written === false) return false;
  store.markSaved(changed);
  return true;
}

export const AgentProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [store] = useState(() => new AgentStore());
  const [saver] = useState(() => createSaver(() => save(store)));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__agentStore = store;

  useEffect(() => {
    void savedSessions().then((saved) => {
      // Before they had a key of their own, conversations were at the top of the file
      if (saved) store.setInitialStates(parsePersistedData((saved._agent ?? saved) as Record<string, PersistedSession>));
    });
    return store.subscribeToSession("")(saver.soon);
  }, [store, saver]);

  useEffect(() => {
    // The person may still decide to stay, so agents stop only once the page goes.
    // The IPC message is sent synchronously and reaches the main process in time.
    const leave = () => {
      store.stopAllAgents();
      void saver.now();
    };
    const ahead = () => void saver.now();
    window.addEventListener("beforeunload", ahead);
    window.addEventListener("pagehide", leave);

    // Only a question so far: the answer may be to stay, and the agents go on.
    const cleanupIpc = window.electron?.ipcRenderer?.on?.(IPC.WINDOW_CONFIRM_CLOSE, ahead);

    return () => {
      window.removeEventListener("beforeunload", ahead);
      window.removeEventListener("pagehide", leave);
      cleanupIpc?.();
    };
  }, [store, saver]);

  return (
    <AgentContext.Provider value={store}>
      {children}
    </AgentContext.Provider>
  );
};

export { AgentContext };

export const useAgentContext = () => {
  const store = useContext(AgentContext);
  if (!store) throw new Error("useAgentContext must be used within an AgentProvider");

  const notifications = useSyncExternalStore(
    store.subscribeToNotifications,
    () => store.notifications
  );

  // We memoize stable callbacks
  const dismissNotification = useCallback((id: number) => {
    store.dismissNotification(id);
  }, [store]);

  const setActiveSessionForNotifications = useCallback((sessionIds: Set<string>) => {
    store.activeSessionIdsForNotifs = sessionIds;
  }, [store]);

  return {
    crossTabNotifications: notifications,
    dismissNotification,
    setActiveSessionForNotifications,
    stopAgentForSession: store.stopAgent,
  };
};

/** Whether its conversation is open. Nothing else of an agent draws again who asks this. */
export const useIsReading = (sessionId: string) => {
  const store = useContext(AgentContext)!;
  const subscribe = useCallback((changed: () => void) => store.subscribeToSession(sessionId)(changed), [store, sessionId]);
  return useSyncExternalStore(subscribe, () => store.getSessionSnapshot(sessionId).isOverlayVisible);
};

export const useAgent = (sessionId: string) => {
  const store = useContext(AgentContext);
  if (!store) {
    throw new Error("useAgent must be used within an AgentProvider");
  }

  const subscribe = useCallback((onStoreChange: () => void) => {
    return store.subscribeToSession(sessionId)(onStoreChange);
  }, [store, sessionId]);

  const state = useSyncExternalStore(
    subscribe,
    () => store.getSessionSnapshot(sessionId)
  );

  return useMemo(() => ({
    ...state,
    setAgentThread: (thread: AgentStep[] | ((prev: AgentStep[]) => AgentStep[])) => store.setAgentThread(sessionId, thread),
    setIsAgentRunning: (isRunning: boolean) => store.updateState(sessionId, { isAgentRunning: isRunning }),
    setIsThinking: (isThinking: boolean) => store.updateState(sessionId, { isThinking }),
    setPendingCommand: (cmd: string | null, kind?: ApprovalKind, place?: string) => store.updateState(sessionId, { pendingCommand: cmd, pendingKind: kind, pendingPlace: place }),
    setPermissionResolve: (resolve: ((allowed: boolean) => void) | null) => store.updateState(sessionId, { permissionResolve: resolve }),
    setAlwaysAllowSession: (allow: boolean) => store.updateState(sessionId, { alwaysAllowSession: allow }),
    isOverlayVisible: state.isOverlayVisible,
    setIsOverlayVisible: (visible: boolean) => store.updateState(sessionId, { isOverlayVisible: visible }),
    draftInput: state.draftInput,
    setDraftInput: (text: string | undefined) => store.updateState(sessionId, { draftInput: text }),
    thinkingEnabled: state.thinkingEnabled,
    setThinkingEnabled: (enabled: boolean) => {
      if (state.mirror) void actInApp(sessionId, "think", enabled).catch(() => {});
      store.updateState(sessionId, { thinkingEnabled: enabled });
    },
    focusTarget: state.focusTarget,
    setFocusTarget: (target: "input" | "terminal") => store.updateState(sessionId, { focusTarget: target }),
    scrollPosition: state.scrollPosition,
    setScrollPosition: (pos: number | undefined) => store.updateState(sessionId, { scrollPosition: pos }),
    cliSession: state.cliSession,
    setCliSession: (cliSession: CliSession | undefined) => store.updateState(sessionId, { cliSession }),
    registerAbortController: (controller: AbortController) => store.registerAbortController(sessionId, controller),
    /** Also in the moment after a run has begun, before anything was drawn again. */
    isRunningNow: () => store.getSessionSnapshot(sessionId).isAgentRunning,
    stopAgent: (onDevice?: boolean) => store.stopAgent(sessionId, onDevice),
    /** Back to what the app has, after something here has not happened there. */
    followAgain: () => {
      const { mirror } = store.getSessionSnapshot(sessionId);
      if (mirror) store.follow(sessionId, mirror);
    },
    resetSession: () => store.resetSession(sessionId),
  }), [state, store, sessionId]);
};
