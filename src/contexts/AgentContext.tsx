import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
  useMemo,
} from "react";
import type { AgentStep, ApprovalKind, CliSession, PanelChromeState } from "../types";
import { IPC } from "../constants/ipc";
import { threadAfterStop } from "../utils/threadAfterStop";
import { notifyDesktop } from "../services/desktopNotify";

/** False when the user is in another app — then even visible panes count as unseen. */
const appFocused = () => typeof document !== "undefined" && document.hasFocus();

interface AgentState {
  agentThread: AgentStep[];
  isAgentRunning: boolean;
  isThinking: boolean;
  pendingCommand: string | null;
  pendingKind?: ApprovalKind;
  permissionResolve: ((allowed: boolean) => void) | null;
  alwaysAllowSession: boolean;
  isOverlayVisible: boolean;
  thinkingEnabled: boolean;
  /** Custom overlay height (px) set by drag resize. undefined = default (50vh). */
  overlayHeight?: number;
  /** Draft input text preserved across tab switches. */
  draftInput?: string;
  /** Which element had focus last: "input" (SmartInput) or "terminal" (xterm). */
  focusTarget?: "input" | "terminal";
  /** Persisted scroll position (scrollTop px) for the agent panel. */
  scrollPosition?: number;
  /** Per-panel collapsible-chrome overrides (input / hints / footer). */
  panelChrome?: PanelChromeState;
  /** Claude Code / Codex conversation this pane continues on follow-ups. */
  cliSession?: CliSession;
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

class AgentStore {
  private states = new Map<string, AgentState>();
  private listeners = new Set<(sessionId: string | null) => void>();
  private abortControllers = new Map<string, AbortController>();
  public notifications: CrossTabNotification[] = [];
  private notifId = 0;
  private prevRunning = new Map<string, boolean>();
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
        if (!d) return;
        const hiddenSession = !this.activeSessionIdsForNotifs.has(d.sessionId);
        if (!hiddenSession && appFocused()) return;
        const secs = Math.round(d.durationMs / 1000);
        const took = secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
        const command = d.command.slice(0, 60);
        if (d.exitCode === 0) this.pushNotification(d.sessionId, "done", `${command} finished in ${took}`);
        else this.pushNotification(d.sessionId, "failed", `${command} failed after ${took}`);
      });
      // Claude Code / Codex panes (detected by the status-bar bridge).
      window.addEventListener("tron:externalAgent", (e: Event) => {
        const d = (e as CustomEvent).detail as
          | { sessionId: string; kind: "finished" | "needs-approval"; label: string }
          | undefined;
        if (!d) return;
        if (this.activeSessionIdsForNotifs.has(d.sessionId) && appFocused()) return;
        if (d.kind === "needs-approval") this.pushNotification(d.sessionId, "waiting", `${d.label} needs your approval`);
        else this.pushNotification(d.sessionId, "done", `${d.label} finished`);
      });
    }
  }

  /** Add a cross-tab toast notification (auto-dismisses). */
  pushNotification = (sessionId: string, kind: NoticeKind, message: string) => {
    const id = ++this.notifId;
    this.notifications = [...this.notifications, { id, sessionId, kind, message }];
    this.notifyNotifications();
    notifyDesktop(message, sessionId);
    setTimeout(() => this.dismissNotification(id), 8000);
  };

  getSnapshot = () => this.states;

  getListenerCount = () => this.listeners.size;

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
    for (const listener of this.listeners) {
      listener(sessionId);
    }
  }

  private notifyNotifications() {
    for (const listener of this.notificationListeners) {
      listener();
    }
  }

  setInitialStates(states: Map<string, AgentState>) {
    this.states = states;
    for (const [id, state] of states.entries()) {
      this.prevRunning.set(id, state.isAgentRunning);
    }
    this.notify(null);
  }

  updateState = (sessionId: string, updates: Partial<AgentState> | ((prev: AgentState) => Partial<AgentState>)) => {
    const current = this.states.get(sessionId) || defaultState;
    const changes = typeof updates === "function" ? updates(current) : updates;

    const keys = Object.keys(changes) as (keyof AgentState)[];
    if (keys.every((k) => current[k] === changes[k])) return;

    const next = { ...current, ...changes };
    const nextStates = new Map(this.states);
    nextStates.set(sessionId, next);
    this.states = nextStates;

    // Notification logic
    const wasRunning = this.prevRunning.get(sessionId) ?? false;
    const isRunning = next.isAgentRunning;
    if (wasRunning && !isRunning && (!this.activeSessionIdsForNotifs.has(sessionId) || !appFocused())) {
      const last = next.agentThread[next.agentThread.length - 1];
      const said = last?.output.slice(0, 80);
      if (last?.step === "stopped") this.pushNotification(sessionId, "done", "The agent was stopped");
      else if (last?.step === "error") this.pushNotification(sessionId, "failed", said || "The agent ran into an error");
      else this.pushNotification(sessionId, "done", (last?.step === "done" || last?.step === "success") && said ? said : "The agent finished");
    }
    this.prevRunning.set(sessionId, isRunning);

    this.notify(sessionId);
  }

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

  stopAgent = (sessionId: string) => {
    // Nothing running → nothing to stop. Without this, a stray call (e.g. the
    // command palette's Stop Agent on an idle session) would append a spurious
    // "Stopped" step, force the overlay open, and broadcast the PREVIOUS
    // task's prompt back into the input box.
    if (!this.states.get(sessionId)?.isAgentRunning) return;
    const controller = this.abortControllers.get(sessionId);
    if (controller) {
      controller.abort();
      this.abortControllers.delete(sessionId);
    }

    const current = this.states.get(sessionId) || defaultState;
    if (current.permissionResolve) {
      current.permissionResolve(false);
    }

    // Recover the unfinished prompt so SmartInput can offer it back. The running
    // task is recorded as the most recent "separator" step (see useAgentRunner);
    // strip any encoded image payload that follows the prompt text.
    const lastSeparator = [...current.agentThread]
      .reverse()
      .find((s) => s.step === "separator");
    let unfinishedPrompt = lastSeparator?.output ?? "";
    const imgIdx = unfinishedPrompt.indexOf("\n---images---\n");
    if (imgIdx >= 0) unfinishedPrompt = unfinishedPrompt.slice(0, imgIdx);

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
    window.dispatchEvent(new CustomEvent("tron:agent-activity", { detail: { sessionId, running: false } }));

    // Offer the unfinished prompt back to the input box and pause the queue so
    // a manual stop doesn't silently auto-fire the next queued message.
    // SmartInput (restores the prompt if its box is empty) and TerminalPane
    // (suppresses one queue-drain) listen for this.
    window.dispatchEvent(
      new CustomEvent("tron:agentManuallyStopped", {
        detail: { sessionId, prompt: unfinishedPrompt },
      }),
    );
  }

  stopAllAgents = () => {
    for (const [sessionId, state] of this.states) {
      if (state.isAgentRunning) {
        this.stopAgent(sessionId);
      }
    }
  }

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

  duplicateSession = (fromSessionId: string, toSessionId: string) => {
    const current = this.states.get(fromSessionId);
    if (!current) return;
    const nextStates = new Map(this.states);
    nextStates.set(toSessionId, {
      ...current,
      isAgentRunning: false,
      isThinking: false,
      pendingCommand: null,
      permissionResolve: null,
    });
    this.states = nextStates;
    this.notify(toSessionId);
  }

  /** A pane split off another starts with the same hidden-chrome overrides. */
  inheritPanelChrome = (fromSessionId: string, toSessionId: string) => {
    const chrome = this.states.get(fromSessionId)?.panelChrome;
    if (chrome && Object.keys(chrome).length > 0) this.updateState(toSessionId, { panelChrome: { ...chrome } });
  };

  /** Extract persistable agent state for saving a tab snapshot. */
  getSessionPersistable = (sessionId: string): {
    agentThread: AgentStep[];
    overlayHeight?: number;
    draftInput?: string;
    thinkingEnabled?: boolean;
    scrollPosition?: number;
  } | null => {
    const state = this.states.get(sessionId);
    if (!state || state.agentThread.length === 0) return null;
    return {
      agentThread: state.agentThread.filter(s => s.step !== "thinking"),
      overlayHeight: state.overlayHeight,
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
    nextStates.set(sessionId, {
      ...defaultState,
      agentThread: data.agentThread,
      isOverlayVisible: data.agentThread.length > 0,
      overlayHeight: data.overlayHeight,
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

type PersistedSession = { agentThread: AgentStep[]; overlayHeight?: number; draftInput?: string; thinkingEnabled?: boolean; scrollPosition?: number; isOverlayVisible?: boolean; panelChrome?: PanelChromeState; cliSession?: CliSession };

function parsePersistedData(parsed: Record<string, PersistedSession>): Map<string, AgentState> {
  const map = new Map<string, AgentState>();
  const transientSteps = new Set(["thinking", "streaming", "executing"]);

  for (const [id, data] of Object.entries(parsed)) {
    const hasThread = data.agentThread?.length > 0;
    const hasDraft = !!data.draftInput;
    const hasHeight = typeof data.overlayHeight === "number";
    const hasChrome = !!data.panelChrome && Object.keys(data.panelChrome).length > 0;

    if (hasThread || hasDraft || hasHeight || hasChrome) {
      let wasInterrupted = false;
      const cleanedThread = (data.agentThread || []).filter((s) => {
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
        overlayHeight: data.overlayHeight,
        draftInput: data.draftInput,
        thinkingEnabled: data.thinkingEnabled ?? defaultState.thinkingEnabled,
        scrollPosition: data.scrollPosition,
        panelChrome: data.panelChrome,
        cliSession: data.cliSession,
      });
    }
  }
  return map;
}

async function loadPersistedAgentState(): Promise<Map<string, AgentState>> {
  try {
    const saved = await window.electron?.ipcRenderer?.readSessions?.();
    if (saved) {
      // Agent data is namespaced under _agent key
      const agentData = (saved as any)._agent;
      if (agentData) return parsePersistedData(agentData as Record<string, PersistedSession>);
      // Backwards compatibility: try raw session keys (pre-namespace format)
      return parsePersistedData(saved as Record<string, PersistedSession>);
    }
  } catch (e) {
    console.warn("Failed to load persisted agent state from file:", e);
  }
  return new Map();
}

export const AgentProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [store] = useState(() => new AgentStore());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__agentStore = store;
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    loadPersistedAgentState().then((loaded) => {
      if (loaded.size > 0) {
        store.setInitialStates(loaded);
      }
      hasLoadedRef.current = true;
    });
  }, [store]);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Shared save function — serializes current state to file via IPC
  const flushSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const serializable: Record<string, PersistedSession> = {};
    for (const [id, state] of store.getSnapshot()) {
      const hasThread = state.agentThread.length > 0;
      const hasDraft = !!state.draftInput;
      const hasHeight = typeof state.overlayHeight === "number";
      const hasChrome = !!state.panelChrome && Object.keys(state.panelChrome).length > 0;

      if (hasThread || hasDraft || hasHeight || hasChrome) {
        const persistableThread = state.agentThread.filter(
          (s) => s.step !== "thinking" && s.step !== "streaming",
        );
        serializable[id] = {
          agentThread: persistableThread,
          ...(hasHeight ? { overlayHeight: state.overlayHeight } : {}),
          ...(hasDraft ? { draftInput: state.draftInput } : {}),
          thinkingEnabled: state.thinkingEnabled,
          ...(typeof state.scrollPosition === "number" ? { scrollPosition: state.scrollPosition } : {}),
          isOverlayVisible: state.isOverlayVisible,
          ...(hasChrome ? { panelChrome: state.panelChrome } : {}),
          ...(state.cliSession ? { cliSession: state.cliSession } : {}),
        };
      }
    }
    window.electron?.ipcRenderer?.writeSessions?.({ _agent: serializable })?.catch?.((e: unknown) => {
      console.warn("Failed to persist agent sessions:", e);
    });
  }, [store]);

  // Subscribe to ALL state changes (empty sessionId = wildcard) and debounce-save
  useEffect(() => {
    return store.subscribeToSession("")(() => {
      if (!hasLoadedRef.current) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(flushSave, 500);
    });
  }, [store, flushSave]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      store.stopAllAgents();
      // Flush save immediately — the IPC message is sent synchronously,
      // only the response is async, so it reaches the main process before unload.
      flushSave();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    let cleanupIpc: (() => void) | undefined;
    if (window.electron?.ipcRenderer?.on) {
      cleanupIpc = window.electron.ipcRenderer.on(
        IPC.WINDOW_CONFIRM_CLOSE,
        () => {
          store.stopAllAgents();
          flushSave();
        },
      );
    }

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      cleanupIpc?.();
    };
  }, [store, flushSave]);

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
    duplicateAgentSession: store.duplicateSession,
    getSessionPersistable: store.getSessionPersistable,
    restoreAgentSession: store.restoreSession,
    stopAgentForSession: store.stopAgent,
  };
};

/** Store action only — no subscription, so the layout doesn't re-render on agent updates. */
export const useInheritPanelChrome = () => {
  const store = useContext(AgentContext);
  if (!store) throw new Error("useInheritPanelChrome must be used within an AgentProvider");
  return store.inheritPanelChrome;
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
    setPendingCommand: (cmd: string | null, kind?: ApprovalKind) => store.updateState(sessionId, { pendingCommand: cmd, pendingKind: kind }),
    setPermissionResolve: (resolve: ((allowed: boolean) => void) | null) => store.updateState(sessionId, { permissionResolve: resolve }),
    setAlwaysAllowSession: (allow: boolean) => store.updateState(sessionId, { alwaysAllowSession: allow }),
    isOverlayVisible: state.isOverlayVisible,
    setIsOverlayVisible: (visible: boolean) => store.updateState(sessionId, { isOverlayVisible: visible }),
    overlayHeight: state.overlayHeight,
    setOverlayHeight: (height: number | undefined) => store.updateState(sessionId, { overlayHeight: height }),
    draftInput: state.draftInput,
    setDraftInput: (text: string | undefined) => store.updateState(sessionId, { draftInput: text }),
    thinkingEnabled: state.thinkingEnabled,
    setThinkingEnabled: (enabled: boolean) => store.updateState(sessionId, { thinkingEnabled: enabled }),
    focusTarget: state.focusTarget,
    setFocusTarget: (target: "input" | "terminal") => store.updateState(sessionId, { focusTarget: target }),
    scrollPosition: state.scrollPosition,
    setScrollPosition: (pos: number | undefined) => store.updateState(sessionId, { scrollPosition: pos }),
    panelChrome: state.panelChrome,
    setPanelChrome: (chrome: PanelChromeState | undefined) => store.updateState(sessionId, { panelChrome: chrome }),
    cliSession: state.cliSession,
    setCliSession: (cliSession: CliSession | undefined) => store.updateState(sessionId, { cliSession }),
    registerAbortController: (controller: AbortController) => store.registerAbortController(sessionId, controller),
    stopAgent: () => store.stopAgent(sessionId),
    resetSession: () => store.resetSession(sessionId),
  }), [state, store, sessionId]);
};
