import React, { createContext, useContext, useState, useEffect, useEffectEvent, useLayoutEffect, useRef, useCallback } from "react";
import type {
  Attempt,
  LayoutNode,
  Tab,
  TerminalSession,
  SplitDirection,
  AIConfig,
  SSHConnectionConfig,
  SyncTab,
} from "../types";
import { subscribeBlocks } from "../services/blocks";
import { usualSize } from "../services/terminalSize";
import { aiService } from "../services/ai";
import { STORAGE_KEYS } from "../constants/storage";
import { IPC } from "../constants/ipc";
import { giveKeysBack } from "../services/keys";
import { isFromApp, isSshOnly } from "../services/mode";
import { withoutKeys } from "../services/ai/storedKeys";
import { leftBy, putAbove } from "../services/sessionPicture";
import { isServerConnected, NoAnswer, onServerReconnect, reached } from "../services/ws-bridge";
import { otherTabs } from "../services/page";
import { SignInNeeded } from "../services/signIn";
import { shortName } from "../services/ai/providerNames";
import { appSessions, heardOf, isListed, nextInApp, showFromApp, watchAppSessions } from "../services/appSessions";
import { actInApp } from "../services/conversations";
import { connectSavedHost, signsInAlone, type ShellThere } from "../services/savedHosts";
import { editSavedTabs } from "../services/savedTabs";
import { showSection } from "../features/settings/currentSection";
import { resolveSection } from "../features/settings/sections";
import { useHandler } from "../hooks/useHandler";
import { matchesHotkey } from "../hooks/useHotkey";
import { selectTabByIndex } from "../utils/tabSwitcher";
import { groupTabs, isHere, isOverSsh, LOCAL_MACHINE, leaves, machineKey } from "../utils/machines";
import { dropDraft, unsavedChanges } from "../services/drafts";
import { memory } from "../services/memory";
import { removePaneFromTree, splitBeside, subtreeContainsSession, countLeaves } from "../utils/paneNav";
import { useConfig } from "./ConfigContext";
import { AgentContext } from "./AgentContext";
import { runningProgram } from "../services/running";
import { savedSessions } from "../services/savedSessions";
import { closeQuestion, isSession, panesOf, putBack, type Closed } from "../utils/closedTabs";
import { readLayout, savedLayout, type Dated } from "../utils/savedLayout";
import { pruneTermSnapshots } from "../utils/termSnapshot";
import { isPermanentConnectError, reconnectDelay } from "../utils/reconnect";
import { newId as uuid } from "../utils/id";
import { isElectronApp } from "../utils/platform";
import { sayError } from "../utils/sayError";
import { referenceTo, referenceToAgent, type Agent, type Past } from "../services/pastConversations";
import { awaitProgram } from "../services/programSays";
import { connectRemote, disconnectRemote, createRemotePTY, getRemoteConnectionId, getActiveRemoteConnections, reviveRemoteSession, unregisterRemoteSession } from "../services/remote-bridge";

/** How long a closed session goes on, ready to come back. */
const COMES_BACK_MS = 10_000;
/** Snapshots of sessions that ended, for the shortcut that brings back the last one. */
const MOST_ENDED = 10;
const NOT_A_SHELL = /^(settings|ssh-connect|browser-|editor-|pixel-agents)/;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** A shell that somebody wants. */
interface Wanted {
  cwd?: string;
  reconnectId?: string;
  /** The closed session that it takes the place of, or what is to begin there. */
  of?: string;
  /** What it is called from now on. With it a second try finds what the first one has made. */
  newId?: string;
  /** In the home folder, although its own is away. */
  atHome?: boolean;
}
/** What came of it. */
type Made = Pick<TerminalSession, "id" | "noShell">;
const stateOf = ({ noShell }: Made) => ({ exited: noShell ? 1 : null, noShell });

/** A connection that breaks says nothing about a session. The next one asks again. */
const isUnsure = (error: unknown) => error instanceof NoAnswer;

/** So long the window waits for its shells, and a new session for its own. */
const START_MS = 4_000;
const SOON_MS = 400;
/** A drive that is connected again tells nobody. */
const AWAY_MS = 3_000;

function toast(message: string) {
  window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));
}

/** Pane-kind override for splits: default clones the current session kind;
 *  "local" forces a local PTY; sshProfileId forces an SSH pane; and
 *  remoteConnectionId forces a PTY on a connected remote Tron server. */
export type SplitOptions = {
  kind?: "local" | "browser" | { sshProfileId: string } | { remoteConnectionId: string };
  /** Initial URL for a browser pane (kind: "browser") — e.g. a link clicked in the terminal. */
  url?: string;
  /** The session it comes from, whose computer an address like localhost means. */
  sourceSessionId?: string;
};

/** A device asks for a new terminal, with a session for one more beside it, or for one on a machine. */
type DeviceWish = Pick<TerminalSession, "from" | "cwd"> & { /** What the new session is called. */ id?: string; sessionId?: string; of?: string; machine?: SSHConnectionConfig & { sessionId: string } };

interface LayoutContextType {
  tabs: Tab[];
  activeTabId: string;
  sessions: Map<string, TerminalSession>;
  activeSessionId: string | null;
  createTab: (cwd?: string) => Promise<void>;
  /** A new session in a folder, with an agent in it. */
  startAgent: (folder: string, agent: Agent) => Promise<void>;
  /** Goes on with a past conversation: in the session where it is open already, or in a new one. */
  goOnWith: (past: Past) => Promise<void>;
  /** A new tab on whichever machine this session runs on. */
  createTabOnMachineOf: (sessionId: string) => Promise<void>;
  /** A terminal of the app on this computer, the same shell. Closing it here only lets go of it. */
  openAppSession: (sessionId: string) => Promise<boolean>;
  /** Takes sessions off the screen, and asks first only if something would be lost for good. */
  closeTabs: (tabIds: string[]) => Promise<void>;
  /** The same for one pane. `now` ends it at once without asking, for a folder that is going away. */
  closePane: (sessionId: string, now?: boolean) => Promise<void>;
  /** Closed a moment ago. Their shells still run. */
  closed: Closed[];
  /** Puts back what was closed last, or this one. */
  bringBack: (id?: string) => Promise<void>;
  /** Ends what was closed without waiting. */
  letGo: (id: string) => Promise<void>;
  selectTab: (tabId: string) => void;
  splitUserAction: (direction: SplitDirection, opts?: SplitOptions) => Promise<void>;
  updateSessionConfig: (sessionId: string, config: Partial<AIConfig>) => void;
  updateSession: (sessionId: string, updates: Partial<TerminalSession>) => void;
  addInteraction: (
    sessionId: string,
    interaction: { role: "user" | "agent"; content: string; timestamp: number },
  ) => void;
  clearInteractions: (sessionId: string) => void;
  markSessionDirty: (sessionId: string) => void;
  updateSplitSizes: (path: number[], sizes: number[]) => void;
  openSettingsTab: (section?: string) => void;
  /** Leave the address out for an empty page. */
  openBrowserTab: (url?: string, sourceSessionId?: string) => void;
  /** Remembers where a web page pane went, for its name and the next start. */
  setPaneUrl: (sessionId: string, url: string) => void;
  openEditorTab: (filePath: string, sourceSessionId?: string) => void;
  /** Open the file editor in a split beside the active pane (side-by-side). */
  openEditorSplit: (filePath: string, sourceSessionId?: string) => void;
  createRemoteTab: (url: string, signal?:AbortSignal) => Promise<void>;
  /** Which settings section to show when settings tab opens. */
  reorderTabs: (fromIndex: number, toIndex: number) => void;
  focusSession: (sessionId: string) => void;
  /** Bring a session on screen: selects its tab, then its pane. */
  revealSession: (sessionId: string) => void;
  /** SessionId of the maximized pane in the active tab, or null. */
  maximizedSessionId: string | null;
  /** Toggle maximize for a pane (defaults to the active pane) in the active tab. */
  toggleMaximizePane: (sessionId?: string) => void;
  renameTab: (sessionId: string, title: string, opts?: { force?: boolean }) => void;
  /** A new session in a folder on the machine of another, in a tab right after its own. A title is kept for good. */
  /** `attempt`: with an agent in it that tries something. */
  openFolder: (besideId: string, cwd?: string, title?: string, way?: "there" | "below" | "beside", attempt?: Attempt) => Promise<string>;
  /** How far an agent is that tries something. */
  noteAttempt: (sessionId: string, now: Pick<Attempt, "toldAt" | "doneAt" | "isStuck" | "isCut">) => void;
  openForDevice: (wish: DeviceWish) => Promise<{ id: string; cwd?: string }>;
  /** Whether that works on the machine of this session without asking for a password. */
  canOpenBelow: (sessionId: string) => Promise<boolean>;
  showBeside: (besideId: string, what: { file: string } | { url: string }) => void;
  /** Check whether the tab containing sessionId has its title locked (user-renamed or auto-named). */
  isTabTitleLocked: (sessionId: string) => boolean;
  /** Lock the tab title for the tab containing sessionId (prevents future auto-renames). */
  lockTabTitle: (sessionId: string) => void;
  /** Takes the name away that somebody gave, so the session is called after its folder or its agent again. */
  freeTabTitle: (sessionId: string) => void;
  duplicateTab: (tabId: string) => Promise<void>;
  createSSHTab: (config: SSHConnectionConfig, signal?: AbortSignal) => Promise<void>;
  /** Signs in again for every pane that lost this machine. Each keeps its id and its output. */
  resumeSSH: (config: SSHConnectionConfig, signal?: AbortSignal) => Promise<void>;
  resumeRemote: (url: string, signal?: AbortSignal) => Promise<void>;
  /** Stop auto-saving layout and clear persisted data. Call before window close without saving. */
  discardPersistedLayout: () => void;
  /** Save a tab's complete state under this name (one-shot, no sync tracking). */
  saveTab: (tabId: string, name: string) => Promise<void>;
  /** Load a saved tab snapshot, creating fresh PTY sessions with restored state. */
  loadSavedTab: (saved: SyncTab) => Promise<void>;
  isHydrated: boolean;
  /** Server is unreachable — tabs restored from cache, terminal panes show retry overlay. */
  serverDisconnected: boolean;
  /** Register a styled confirm dialog (replaces window.confirm for tab close). */
  setConfirmHandler: (handler: (message: string, description?: string) => Promise<boolean>) => void;
  /** Trigger an immediate CWD refresh for a session (or the active session). */
  refreshCwd: (sessionId?: string) => Promise<void>;
  /** Reconnect a disconnected SSH session using its stored profile. */
  reconnectSSH: (sessionId: string) => Promise<void>;
  /** Retry a disconnected SSH/remote pane now, or ask for what it needs to sign in. */
  reconnectSession: (sessionId: string) => Promise<void>;
  /** Retry every disconnected SSH/remote pane now. */
  reconnectAll: () => void;
  /** Respawn the PTY of a pane whose shell process died (keeps the same session id). */
  restartShell: (sessionId: string, atHome?: boolean) => Promise<void>;
}

const LayoutContext = createContext<LayoutContextType | null>(null);

export const useLayout = () => {
  const context = useContext(LayoutContext);
  if (!context) throw new Error("useLayout must be used within LayoutProvider");
  return context;
};

/** The same path on another machine is another file. */
const isEditorFor = (pane: Extract<LayoutNode, { type: "leaf" }>, filePath: string, machine: string) =>
  pane.contentType === "editor" && pane.editorPath === filePath && (pane.machine ?? LOCAL_MACHINE) === machine;

export const LayoutProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const agents = useContext(AgentContext);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("");
  const [sessions, setSessions] = useState<Map<string, TerminalSession>>(
    new Map(),
  );

  // Expose sessions for E2E tests
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__layoutSessions = sessions;

  // Ref tracking latest tabs for use in closures
  const tabsRef = useRef(tabs);
  useEffect(() => { tabsRef.current = tabs; }, [tabs]);

  // Tab visit history — most recent at end. Used to jump to last-visited tab on close.
  const tabHistoryRef = useRef<string[]>([]);
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  // Track which sessions were live-PTY reconnects (PTY survived in server memory).
  // Used to set the `reconnected` flag accurately — avoids false positives when
  // a fresh PTY is created with the same session ID after grace period expiry.
  const livePtyReconnectsRef = useRef(new Set<string>());
  /** The folder a shell began in names its session until the shell says where it is. */
  const startedIn = useRef(new Map<string, string>());
  /** Terminals that the app has made or shown to this page. */
  const fromApp = useRef(new Map<string, TerminalSession["inApp"]>());

  /** Starts a shell, or finds the one that is there. On the line of a phone it takes more than one try. */
  const createPTY = async ({ cwd, reconnectId, newId = reconnectId ? undefined : uuid(), of, atHome }: Wanted): Promise<Made> => {
    const waits = isElectronApp() ? [0] : [0, 1000, 2000];

    /** Parse createSession result — handles both old string and new object format. */
    const parseResult = (result: any): Made => {
      if (typeof result === "object" && result?.sessionId) {
        if (result.away) return { id: result.sessionId, noShell: { why: "away", ...result.away, of } };
        if (result.reconnected) livePtyReconnectsRef.current.add(result.sessionId);
        if (result.cwd) startedIn.current.set(result.sessionId, result.cwd);
        if (result.inApp) fromApp.current.set(result.sessionId, result.inApp);
        return { id: result.sessionId };
      }
      return { id: result as string };
    };
    let text = "";

    for (let attempt = 0; attempt < waits.length; attempt++) {
      if (waits[attempt]) await new Promise((resolve) => setTimeout(resolve, waits[attempt]));
      try {
        const result = await window.electron!.ipcRenderer.invoke(IPC.TERMINAL_CREATE, {
          ...usualSize(),
          cwd,
          newId,
          reconnectId,
          of,
          atHome,
          canWait: true,
        });
        return parseResult(result);
      } catch (err) {
        console.warn(`[Layout] createPTY attempt ${attempt + 1} failed:`, err);
        text = sayError(err);
        // That says nothing about the shell. It starts with the next connection, or is there already.
        if (isUnsure(err)) {
          await reached();
          attempt = -1;
        }
      }
    }

    // In a browser it may belong to another device by now, and this one gets its own.
    if (reconnectId && !isElectronApp()) {
      try {
        console.warn("[Layout] createPTY falling back to fresh PTY (no reconnectId)");
        const result = await window.electron!.ipcRenderer.invoke(IPC.TERMINAL_CREATE, {
          ...usualSize(),
          cwd,
        });
        return parseResult(result);
      } catch (err) {
        console.warn("[Layout] createPTY fresh fallback also failed:", err);
      }
    }

    return { id: (reconnectId ?? newId)!, noShell: { why: "failed", text, of } };
  };

  // Server disconnected state — when true, tabs are restored from localStorage
  // but have no PTY backing. Terminal panes show a retry overlay.
  const [serverDisconnected, setServerDisconnected] = useState(false);

  /** Restore tab structure from saved state WITHOUT creating PTY sessions.
   *  Used when the server is unreachable on startup so tabs don't disappear. */
  const restoreTabsOffline = (
    savedTabs: Tab[],
    savedCwds: Record<string, string>,
    parsed: any,
  ): { tabs: Tab[]; sessions: Map<string, TerminalSession> } | null => {
    if (!savedTabs || savedTabs.length === 0) return null;
    const offlineSessions = new Map<string, TerminalSession>();
    // Keep existing session IDs from the saved layout — no PTY behind them
    const collectSessions = (node: LayoutNode) => {
      if (node.type === "leaf") {
        if (node.contentType === "settings" || node.contentType === "browser" || node.contentType === "editor" || node.contentType === "ssh-connect") return;
        const id = node.sessionId;
        const config = (parsed.sessionConfigs || {})[id] || aiService.getConfig();
        const savedTitle = (parsed.sessionTitles || {})[id];
        offlineSessions.set(id, {
          id,
          title: savedTitle || "Terminal",
          titleLocked: (parsed.sessionTitleLocked || {})[id] ?? false,
          cwd: savedCwds[id],
          aiConfig: config,
          interactions: (parsed.sessionInteractions || {})[id] || [],
          dirty: false, // Reset on app restart — user hasn't interacted yet this session
          sshProfileId: (parsed.sessionSSHProfileIds || {})[id],
          remoteUrl: (parsed.sessionRemoteUrls || {})[id],
          inApp: (parsed.sessionsInApp || {})[id],
          from: (parsed.sessionsFrom || {})[id],
          attempt: (parsed.sessionAttempts || {})[id],
        });
      } else if (node.children) {
        node.children.forEach(collectSessions);
      }
    };
    savedTabs.forEach((tab) => collectSessions(tab.root));
    // Back-compat: infer tab.titleLocked from session-level lock if missing
    const tabsWithLock = savedTabs.map((tab) => {
      if (tab.titleLocked) return tab;
      let locked = false;
      const walk = (n: LayoutNode) => {
        if (locked) return;
        if (n.type === "leaf") {
          if ((parsed.sessionTitleLocked || {})[n.sessionId]) locked = true;
        } else n.children.forEach(walk);
      };
      walk(tab.root);
      return locked ? { ...tab, titleLocked: true } : tab;
    });
    return { tabs: tabsWithLock, sessions: offlineSessions };
  };

  // Flag to disable auto-save when user chose "Exit Without Saving"
  const skipSaveRef = useRef(false);
  // Disconnected SSH/remote panes: consecutive failures + when the next auto-retry is due
  const reconnectFailuresRef = useRef(new Map<string, { failures: number; nextAt: number }>());
  const reconnectInFlightRef = useRef(new Set<string>());
  const reconnectedAtRef = useRef(new Map<string, number>());

  /** Count a failed connect for a disconnected pane and return its new `disconnected` state. */
  const recordConnectFailure = (sessionId: string, err: unknown, overSsh = false): NonNullable<TerminalSession["disconnected"]> => {
    const error = sayError(err);
    const failures = (reconnectFailuresRef.current.get(sessionId)?.failures ?? 0) + 1;
    const nextAt = Date.now() + reconnectDelay(failures);
    reconnectFailuresRef.current.set(sessionId, { failures, nextAt });
    const goesOn = sessionsRef.current.get(sessionId)?.disconnected?.goesOn;
    if (!isPermanentConnectError(String(err))) return { error, retryAt: nextAt, goesOn };
    return { error, manualOnly: true, signIn: overSsh || err instanceof SignInNeeded, goesOn };
  };
  // Guard: prevent save effect from running before init has read saved state
  const initDoneRef = useRef(false);
  const lastSavedRef = useRef("");
  // Guard: prevent double-init from React StrictMode (effects fire twice in dev)
  const initCalledRef = useRef(false);

  const discardPersistedLayout = useCallback(async () => {
    skipSaveRef.current = true;
    // Clear persisted data
    memory.drop(STORAGE_KEYS.LAYOUT);
    // Shells on other computers would go on there, and nobody would know of them.
    for (const [id, { sshProfileId }] of sessionsRef.current) if (sshProfileId) window.electron?.ipcRenderer?.send(IPC.TERMINAL_CLOSE, id);
    // Write discard flag to sessions file (fs.writeFileSync — guaranteed on disk)
    // On next startup, hydration checks this flag and ignores localStorage
    await window.electron?.ipcRenderer?.writeSessions?.({ _discardLayout: true })?.catch?.(() => { });
    // Clear in-memory state so auto-save effect has nothing to re-save
    setTabs([]);
    setSessions(new Map());
    setActiveTabId("");
  }, []);

  // Persistence Logic — guarded by initDoneRef to prevent clearing saved state
  // before init has read it (save effect fires before init effect on first render)
  useEffect(() => {
    if (!initDoneRef.current) return; // Don't persist until initialization is complete
    if (serverDisconnected) return; // Don't overwrite saved state while offline (sessions have no PTY backing)
    if (skipSaveRef.current) {
      // Actively clear any stale saved state after "Exit Without Saving"
      memory.drop(STORAGE_KEYS.LAYOUT);
      return;
    }
    // A page for connecting is made again at the start
    const kept = tabs.filter((t) => t.root.type !== "leaf" || t.root.contentType !== "ssh-connect");
    if (kept.length === 0) {
      lastSavedRef.current = "";
      memory.drop(STORAGE_KEYS.LAYOUT);
      return;
    }
    const state = savedLayout(kept, activeTabId, tabHistoryRef.current, sessions);
    const same = JSON.stringify(state);
    if (same === lastSavedRef.current) return;
    lastSavedRef.current = same;
    const dated = { ...state, savedAt: Date.now() };
    const isElsewhere = otherTabs();
    pruneTermSnapshots((id) => sessions.has(id) || isElsewhere(id));
    memory.set(STORAGE_KEYS.LAYOUT, JSON.stringify(dated));
    // Async backup to file (survives localStorage loss, private mode, a crash, etc.)
    window.electron?.ipcRenderer?.writeSessions?.({ _layout: dated })?.catch?.(() => { });
  }, [tabs, activeTabId, sessions]);

  // Hydration / Initialization
  useEffect(() => {
    if (initCalledRef.current) return;
    initCalledRef.current = true;

    /** Create the default connect-tab placeholder for SSH-only mode. */
    const createConnectTab = () => {
      const tabId = uuid();
      setTabs([{
        id: tabId,
        title: "Terminal",
        root: { type: "leaf", sessionId: "ssh-connect", contentType: "ssh-connect" },
        activeSessionId: null,
      }]);
      setActiveTabId(tabId);
    };

    const begin = () => (isSshOnly() ? createConnectTab() : openNext());

    const init = async () => {
      let fileLayout: string | null = null;
      // Check file-based discard flag (written by "Exit Without Saving")
      // This is reliable because fs.writeFileSync guarantees it's on disk
      try {
        const sessionsData = await savedSessions();
        if (sessionsData && (sessionsData as any)._discardLayout) {
          // Clear stale localStorage and reset sessions file
          memory.drop(STORAGE_KEYS.LAYOUT);
          if (isElectronApp()) agents?.keepOnly([]);
          window.electron?.ipcRenderer?.writeSessions?.({ _discardLayout: false, _layout: null })?.catch?.(() => { });
          return void (await begin());
        }
        // Chromium writes localStorage to the disk only now and then, so after a crash it can be minutes behind the
        // file. In a browser all its tabs share the file, and it only counts where nothing else is left.
        const { _layout: filed } = (sessionsData ?? {}) as { _layout?: Dated };
        const own = readLayout(memory.get(STORAGE_KEYS.LAYOUT));
        if (filed && (!own || (isElectronApp() && (filed.savedAt ?? 0) > (own.savedAt ?? 0)))) {
          fileLayout = JSON.stringify(filed, withoutKeys);
          memory.set(STORAGE_KEYS.LAYOUT, fileLayout);
        }
      } catch { /* ignore — continue with normal hydration */ }

      const parsed = readLayout(fileLayout ?? memory.get(STORAGE_KEYS.LAYOUT));
      if (parsed) {
        const activeOf = (tabs: Tab[]) => tabs.find((tab) => tab.id === parsed.activeTabId) ?? tabs[0];
        try {
          const savedTabs = parsed.tabs;
          const savedCwds: Record<string, string> = parsed.sessionCwds || {};

          console.log("Hydrating layout...", savedTabs);

          if (savedTabs.length === 0) return void (await begin());

          const newSessions = new Map<string, TerminalSession>();
          /** What there is to do once the sessions are known. */
          const late: (() => unknown)[] = [];

          // Recursively regenerate sessions for a layout node
          const regenerateNode = async (
            node: LayoutNode,
          ): Promise<LayoutNode | null> => {
            if (node.type === "leaf") {
              // Non-PTY content types — restore as-is (no terminal session needed)
              if (node.contentType === "settings" || node.contentType === "browser" || node.contentType === "editor") {
                return node;
              }

              const oldId = node.sessionId;
              const cwd = savedCwds[oldId];
              const aiConfig = (parsed.sessionConfigs || {})[oldId];
              const interactions = (parsed.sessionInteractions || {})[oldId];
              const summaryConstant = (parsed.sessionSummaries || {})[oldId];
              const sshProfileId = (parsed.sessionSSHProfileIds || {})[oldId];
              const remoteUrl = (parsed.sessionRemoteUrls || {})[oldId];
              const inApp = (parsed.sessionsInApp || {})[oldId];
              const titleLocked = (parsed.sessionTitleLocked || {})[oldId] ?? false;

              let newId: string;
              let disconnected: TerminalSession["disconnected"];
              let state: Partial<TerminalSession> = {};

              if (inApp) {
                const trouble = await showFromApp(oldId, oldId === activeOf(savedTabs).activeSessionId).then(() => null, (error: unknown) => error);
                // Closed in the app meanwhile, it is gone here too. Without a connection it is asked for again as soon as there is one.
                if (trouble && !isUnsure(trouble)) return null;
                if (trouble) late.push(() => isServerConnected() && showAgain(oldId));
                newId = oldId;
              } else if (remoteUrl || sshProfileId) {
                // Opens at once with its last output, and connects while everything else is already in use
                newId = oldId;
                disconnected = { connecting: true };
              } else if (isSshOnly()) {
                // Non-SSH session in SSH-only mode — cannot reconnect
                return null;
              } else {
                // One shell that takes long holds up nothing but itself.
                const starts = createPTY({ cwd, reconnectId: oldId });
                const made = await Promise.race([starts, new Promise<null>((resolve) => setTimeout(resolve, START_MS, null))]);
                newId = made?.id ?? oldId;
                state = made ? stateOf(made) : { isStarting: true };
                if (!made) late.push(() => void starts.then((made) => updateSession(oldId, { isStarting: undefined, ...stateOf(made) })));
              }

              const config = aiConfig || aiService.getConfig();
              newSessions.set(newId, {
                id: newId,
                title: (parsed.sessionTitles || {})[oldId] || "Terminal",
                titleLocked,
                cwd,
                aiConfig: config,
                interactions: interactions || [],
                contextSummary: summaryConstant?.summary,
                contextSummarySourceLength: summaryConstant?.sourceLength,
                dirty: false, // Reset on reconnect — user hasn't interacted yet
                sshProfileId,
                remoteUrl,
                inApp: inApp ?? fromApp.current.get(newId),
                from: (parsed.sessionsFrom || {})[oldId],
                attempt: (parsed.sessionAttempts || {})[oldId],
                disconnected,
                // Mark as reconnected only if we reattached to a live PTY
                // (server confirmed the PTY was still alive). This avoids false
                // positives when a fresh PTY is created with the same session ID
                // after the grace period expired (e.g. mobile OS killed the page).
                reconnected: !!inApp || livePtyReconnectsRef.current.has(newId),
                ...state,
              });
              return { ...node, sessionId: newId };
            } else {
              const newChildren = (await Promise.all(
                node.children.map((c) => regenerateNode(c)),
              )).filter((c): c is LayoutNode => c !== null);
              if (newChildren.length === 0) return null;
              return { ...node, children: newChildren };
            }
          };

          const findFirstSession = (n: LayoutNode): string => {
            if (n.type === "leaf") return n.sessionId;
            return findFirstSession(n.children[0]);
          };

          // Regenerate all tabs in parallel for faster hydration
          const tabResults = await Promise.all(
            savedTabs.map(async (tab): Promise<Tab | null> => {
              const newRoot = await regenerateNode(tab.root);
              if (!newRoot) return null;
              // Back-compat: if saved state predates tab.titleLocked, infer
              // the lock from any session-level titleLocked under this tab.
              let titleLocked = tab.titleLocked === true;
              if (!titleLocked) {
                const walk = (n: LayoutNode) => {
                  if (titleLocked) return;
                  if (n.type === "leaf") {
                    if ((parsed.sessionTitleLocked || {})[n.sessionId]) titleLocked = true;
                  } else n.children.forEach(walk);
                };
                walk(tab.root);
              }
              return {
                ...tab,
                titleLocked,
                root: newRoot,
                activeSessionId: findFirstSession(newRoot),
                // SSH reconnects change session IDs — drop a maximize that no
                // longer points at a live leaf.
                maximizedSessionId:
                  tab.maximizedSessionId && subtreeContainsSession(newRoot, tab.maximizedSessionId)
                    ? tab.maximizedSessionId
                    : null,
              } as Tab;
            }),
          );
          const regeneratedTabs = tabResults.filter((t): t is Tab => t !== null);

          if (regeneratedTabs.length > 0) {
            setSessions(newSessions);
            setTabs(regeneratedTabs);
            late.forEach((then) => then());
            // A web server keeps the conversations of every browser that uses it
            if (isElectronApp()) agents?.keepOnly(regeneratedTabs.flatMap((t) => leaves(t.root)).map((leaf) => leaf.sessionId));
            const liveIds = new Set(regeneratedTabs.map((t) => t.id));
            tabHistoryRef.current = parsed.tabHistory.filter((id) => liveIds.has(id));
            setActiveTabId(activeOf(regeneratedTabs).id);
            return;
          }
          // All tabs failed to reconnect — try offline restore (keep tab structure without PTYs).
          // With a server that answers, they were closed in the app.
          if (!isServerConnected()) {
            const offlineTabs = restoreTabsOffline(savedTabs, savedCwds, parsed);
            if (offlineTabs) {
              setSessions(offlineTabs.sessions);
              setTabs(offlineTabs.tabs);
              const offlineIds = new Set(offlineTabs.tabs.map((t) => t.id));
              tabHistoryRef.current = parsed.tabHistory.filter((id) => offlineIds.has(id));
              setActiveTabId(activeOf(offlineTabs.tabs).id);
              setServerDisconnected(true);
              return;
            }
          }
        } catch (e) {
          console.error("Failed to hydrate state:", e);
          // If the error is a server connection issue, restore tabs offline
          if (isUnsure(e)) {
            const offlineTabs = restoreTabsOffline(parsed.tabs, parsed.sessionCwds || {}, parsed);
            if (offlineTabs) {
              setSessions(offlineTabs.sessions);
              setTabs(offlineTabs.tabs);
              setActiveTabId(activeOf(offlineTabs.tabs).id);
              setServerDisconnected(true);
              return;
            }
          }
          memory.drop(STORAGE_KEYS.LAYOUT);
        }
      }

      // Fallback if no save or error
      await begin();
    };

    // Run once — mark init done so save effect can start persisting
    init().finally(() => { initDoneRef.current = true; setIsHydrated(true); });
  }, []);

  const [isHydrated, setIsHydrated] = useState(false);

  // Re-attach terminal sessions when the server reconnects after a restart.
  // xterm instances keep their rendered content; we just need new PTYs behind them.
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const serverDisconnectedRef = useRef(serverDisconnected);
  serverDisconnectedRef.current = serverDisconnected;
  useEffect(() => {
    onServerReconnect(async () => {
      const currentSessions = sessionsRef.current;
      const wasDisconnected = serverDisconnectedRef.current;
      for (const [sessionId, session] of currentSessions) {
        if (sessionId === "settings" || sessionId.startsWith("ssh-connect")) continue;
        // Skip remote sessions when reconnecting to local server
        // One that is still to start does so by itself, with what is to begin there.
        if (session.exited != null || session.isStarting) continue;
        if (session.remoteUrl) {
          if (!getRemoteConnectionId(sessionId) && !session.disconnected) {
            updateSession(sessionId,{disconnected:{connecting:true}});
          }
          continue;
        }

        if (session.inApp) {
          await showFromApp(sessionId).catch((error: unknown) => !isUnsure(error) && updateSession(sessionId, { exited: 0 }));
          continue;
        }

        if (session.sshProfileId) {
          if (session.disconnected) continue;
          try {
            const exists = await window.electron?.ipcRenderer.invoke("terminal.sessionExists",sessionId);
            if (!exists) throw new Error("SSH session ended while offline.");
          } catch(error) {
            if (sessionsRef.current.has(sessionId)) updateSession(sessionId, {disconnected:recordConnectFailure(sessionId,error)});
          }
          continue;
        }

        try {
          livePtyReconnectsRef.current.delete(sessionId);
          const { id: newId, noShell } = await createPTY({ cwd: session.cwd, reconnectId: sessionId });
          if (noShell) updateSession(sessionId, { exited: 1, noShell });
          // The server has started anew, and so has this shell.
          else if (newId === sessionId && !livePtyReconnectsRef.current.has(sessionId)) {
            window.dispatchEvent(new CustomEvent("tron:terminalReattached", { detail: { sessionId, isNew: true } }));
          }
        } catch (err) {
          console.warn(`[Layout] Failed to re-attach session ${sessionId.slice(0, 8)}…:`, err);
        }
      }
      // Clear disconnected state — terminal panes will hide retry overlay
      if (wasDisconnected) setServerDisconnected(false);
    });
  }, []);

  /** Insert a new tab right after the currently active tab. */
  const insertTabAfterActive = (newTab: Tab) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === activeTabIdRef.current);
      if (idx === -1) return [...prev, newTab]; // fallback: append
      const next = [...prev];
      next.splice(idx + 1, 0, newTab);
      return next;
    });
    setActiveTabId(newTab.id);
  };

  const arrived = useRef("");
  /** For a session that takes a moment to start: it comes to the front, unless somebody has gone elsewhere meanwhile. */
  const arrival = () => {
    const from = activeTabIdRef.current;
    return (tabId: string) => {
      if (![from, arrived.current].includes(activeTabIdRef.current)) return;
      arrived.current = tabId;
      setActiveTabId(tabId);
    };
  };

  const shellHere = async (cwd?: string, of?: string, newId?: string): Promise<Pick<TerminalSession, "id" | "title" | "inApp" | "exited" | "noShell">> => {
    const made = await createPTY({ cwd, of, newId });
    return { id: made.id, title: "Terminal", inApp: fromApp.current.get(made.id), ...stateOf(made) };
  };

  /** `begins`: what Tron starts there, and what the session is called until that has a name of its own. */
  const createTab = async (cwd?: string, begins?: { with: string; name?: string }) => {
    // In SSH-only mode, create a connect tab instead of a local PTY
    if (isSshOnly()) {
      const tabId = uuid();
      const newTab: Tab = {
        id: tabId,
        title: "Terminal",
        root: { type: "leaf", sessionId: "ssh-connect-" + tabId, contentType: "ssh-connect" },
        activeSessionId: null,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(tabId);
      return;
    }

    const show = arrival();
    const add = (made: TerminalSession) => {
      const { id: sessionId } = made;
      if (begins?.name) awaitProgram(sessionId, { name: begins.name });
      setSessions((prev) => new Map(prev).set(sessionId, { ...made, aiConfig: aiService.getConfig(), cwd: cwd ?? startedIn.current.get(sessionId) }));
      const id = uuid();
      setTabs((prev) => [...prev, { id, title: "New Tab", root: { type: "leaf", sessionId }, activeSessionId: sessionId }]);
      show(id);
    };
    const newId = uuid();
    const starts = shellHere(cwd, begins?.with, newId);
    // In the app it is there at once. At the other end of a line, or when it takes long, nobody should wait for it, or type into the session of before.
    const isHere = isElectronApp() && (await Promise.race([starts, new Promise<null>((resolve) => setTimeout(resolve, SOON_MS, null))]));
    if (isHere) return add(isHere);
    add({ id: newId, title: "Terminal", isStarting: true, ...(isFromApp() && { inApp: { isMadeHere: true } }) });
    void starts.then(async (made) => {
      if (made.inApp) await heardOf(newId);
      updateSession(newId, { isStarting: undefined, inApp: made.inApp, cwd: cwd ?? startedIn.current.get(newId), exited: made.id === newId ? made.exited : 1, noShell: made.noShell });
    });
  };

  /** Something is always open. A device shows what the app has, before it asks for one more. */
  const openNext = async (closed?: Set<string>) => {
    const next = await nextInApp(closed);
    if (!next || !(await openAppSession(next))) await createTab();
  };

  /** One more shell on the computer that a session is on. */
  const shellBeside = async (besideId: string, cwd?: string, begins?: string): Promise<Pick<TerminalSession, "id" | "title" | "remoteUrl" | "sshProfileId" | "inApp" | "exited" | "noShell">> => {
    const { remoteUrl, sshProfileId, inApp, title = "Remote" } = sessionsRef.current.get(besideId) ?? {};
    if (inApp?.machine) {
      const { sessionId: id } = (await window.electron!.ipcRenderer.invoke(IPC.APP_ANOTHER, { sessionId: besideId, cwd })) as { sessionId: string };
      return { id, title: "Terminal", inApp: { ...inApp, isMadeHere: true } };
    }
    if (sshProfileId) {
      const made = await connectSavedHost(sshProfileId, undefined, cwd);
      return { id: made.sessionId, title: made.title, sshProfileId };
    }
    if (!remoteUrl) return shellHere(cwd, begins);
    const connection = getRemoteConnectionId(besideId);
    if (!connection) throw new Error("This machine cannot be reached now.");
    return { id: (await createRemotePTY(connection, cwd)).sessionId, title, remoteUrl };
  };

  const createTabOnMachineOf = async (sessionId: string) => {
    const source = sessions.get(sessionId);
    if (!source || isHere(source)) return createTab();
    const show = arrival();
    try {
      if (source.remoteUrl && !getRemoteConnectionId(sessionId)) return await createRemoteTab(source.remoteUrl);
      const made = await shellBeside(sessionId);
      setSessions((prev) => new Map(prev).set(made.id, { ...made, aiConfig: source.aiConfig || aiService.getConfig() }));
      const id = uuid();
      setTabs((prev) => [...prev, { id, title: made.title, root: { type: "leaf", sessionId: made.id }, activeSessionId: made.id }]);
      show(id);
    } catch (e) {
      toast(`Could not connect: ${sayError(e)}`);
    }
  };

  const openAppSession = async (id: string) => {
    try {
      await showFromApp(id, true);
    } catch (error) {
      toast(sayError(error));
      return false;
    }
    agents?.openAgain(id);
    const { machine, noShell } = appSessions().find((one) => one.id === id) ?? {};
    setSessions((prev) => new Map(prev).set(id, { ...stateOf({ id, noShell }), id, title: "Terminal", aiConfig: aiService.getConfig(), reconnected: true, inApp: { machine } }));
    const tabId = uuid();
    setTabs((prev) => [...prev, { id: tabId, title: "New Tab", root: { type: "leaf", sessionId: id }, activeSessionId: id }]);
    setActiveTabId(tabId);
    return true;
  };

  /** The id is chosen by the caller, so that the attempt can be called off before the host has answered. */
  const openSSH = async (sessionId: string, config: SSHConnectionConfig, signal?: AbortSignal) => {
    const ipc = window.electron.ipcRenderer;
    const cancel = () => void ipc.invoke(IPC.SSH_DISCONNECT, sessionId);
    signal?.throwIfAborted();
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const shell = (await ipc.invoke(IPC.SSH_CONNECT, { ...config, sessionId, cols: 80, rows: 30 })) as ShellThere & Pick<TerminalSession, "inApp">;
      signal?.throwIfAborted();
      return shell;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  };

  const addSSHTab = (sessionId: string, { id, name, username, host }: SSHConnectionConfig, about: Partial<TerminalSession> = { sshProfileId: id }) => {
    const title = name || `${username}@${host}`;
    const tabId = uuid();
    setSessions((prev) => new Map(prev).set(sessionId, { id: sessionId, title, aiConfig: aiService.getConfig(), ...about }));
    setTabs((prev) => [...prev, { id: tabId, title, root: { type: "leaf", sessionId }, activeSessionId: sessionId }]);
    return tabId;
  };

  /** On a device that the app serves, the app connects, and shows that session as well. */
  const createSSHTab = async (config: SSHConnectionConfig, signal?: AbortSignal) => {
    const sessionId = `ssh-${uuid()}`;
    const { inApp } = await openSSH(sessionId, { ...config, isNew: true }, signal);
    const { machine } = (inApp && (await heardOf(sessionId))) || {};
    setActiveTabId(addSSHTab(sessionId, config, inApp && { inApp: { ...inApp, machine } }));
  };

  const pendingSettingsTabIdRef = useRef<string | null>(null);

  const openSettingsTab = (section?: string) => {
    // Check if settings tab already exists in current state
    const existing = tabs.find(
      (t) => t.root.type === "leaf" && t.root.contentType === "settings",
    );
    if (existing) {
      // Only navigate to a specific section if explicitly requested
      if (section) showSection(resolveSection(section));
      setActiveTabId(existing.id);
      return;
    }

    // Guard against double-click: ref is set synchronously so the second
    // click sees it even before React re-renders with the updated tabs.
    if (pendingSettingsTabIdRef.current) {
      if (section) showSection(resolveSection(section));
      setActiveTabId(pendingSettingsTabIdRef.current);
      return;
    }

    // A new settings tab starts at the beginning unless a section was requested
    showSection(resolveSection(section ?? null));

    const newTabId = uuid();
    pendingSettingsTabIdRef.current = newTabId;
    const newTab: Tab = {
      id: newTabId,
      title: "Settings",
      root: { type: "leaf", sessionId: "settings", contentType: "settings" },
      activeSessionId: "settings",
    };

    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTabId);
  };

  const openEditorTab = (filePath: string, sourceSessionId?: string) => {
    const machine = machineKey(sessionsRef.current.get(sourceSessionId ?? ""));
    // If an editor tab for this file is already open, focus it
    const existing = tabsRef.current.find((t) => t.root.type === "leaf" && isEditorFor(t.root, filePath, machine));
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const newTabId = uuid();
    const sessionId = `editor-${newTabId}`;
    const fileName = filePath.split(/[/\\]/).pop() || filePath;
    const newTab: Tab = {
      id: newTabId,
      title: fileName,
      root: { type: "leaf", sessionId, contentType: "editor", editorPath: filePath, sourceSessionId, machine },
      activeSessionId: sessionId,
    };
    insertTabAfterActive(newTab);
  };

  /** Open the file editor in a split BESIDE the active pane (side-by-side).
   *  If an editor for this file is already open in the active tab, focus it
   *  instead of opening a duplicate. */
  const openEditorSplit = (filePath: string, sourceSessionId?: string) => {
    // Read from refs (not the render closure) so rapid repeat calls still see
    // the freshly-updated tree and dedup correctly.
    const tab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!tab || !tab.activeSessionId) return;

    const machine = machineKey(sessionsRef.current.get(sourceSessionId ?? ""));
    // Reuse an existing editor pane for this file in the current tab.
    let existingEditorId: string | null = null;
    const findEditor = (node: LayoutNode) => {
      if (node.type === "leaf") {
        if (isEditorFor(node, filePath, machine)) {
          existingEditorId = node.sessionId;
        }
        return;
      }
      node.children.forEach(findEditor);
    };
    findEditor(tab.root);
    if (existingEditorId) {
      focusSession(existingEditorId);
      return;
    }

    const editorSessionId = `editor-${uuid()}`;
    const targetId = tab.activeSessionId;
    const editor: LayoutNode = { type: "leaf", sessionId: editorSessionId, contentType: "editor", editorPath: filePath, sourceSessionId, machine };
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tab.id
          ? { ...t, root: splitBeside(t.root, targetId, editor), activeSessionId: editorSessionId, maximizedSessionId: null }
          : t,
      ),
    );
  };

  const openBrowserTab = (url = "", sourceSessionId?: string) => {
    const newTabId = uuid();
    const sessionId = `browser-${newTabId}`;
    const newTab: Tab = {
      id: newTabId,
      title: "Web page",
      root: { type: "leaf", sessionId, contentType: "browser", url, sourceSessionId },
      activeSessionId: sessionId,
    };
    insertTabAfterActive(newTab);
  };

  const setPaneUrl = useCallback((sessionId: string, url: string) => {
    const move = (node: LayoutNode): LayoutNode => {
      if (node.type === "leaf") return node.sessionId === sessionId && node.url !== url ? { ...node, url } : node;
      const children = node.children.map(move);
      return children.some((c, i) => c !== node.children[i]) ? { ...node, children } : node;
    };
    setTabs((prev) => {
      const next = prev.map((tab) => {
        const root = move(tab.root);
        return root === tab.root ? tab : { ...tab, root };
      });
      return next.some((t, i) => t !== prev[i]) ? next : prev;
    });
  }, []);

  const createRemoteTab = async (url: string, signal?:AbortSignal) => {
    const connectionId = await connectRemote(url,signal);
    let sessionId: string;
    const cancel = () => disconnectRemote(connectionId);
    signal?.addEventListener("abort",cancel,{once:true});
    try {
      signal?.throwIfAborted();
      ({sessionId}=await createRemotePTY(connectionId));
      signal?.throwIfAborted();
    } catch(e) {
      cancel();
      throw e;
    } finally {
      signal?.removeEventListener("abort",cancel);
    }

    let label = "Remote";
    try { label = new URL(url).host || "Remote"; } catch { /* use default */ }

    const defaultConfig = aiService.getConfig();
    setSessions((prev) =>
      new Map(prev).set(sessionId, {
        id: sessionId,
        title: label,
        aiConfig: defaultConfig,
        remoteUrl: url,
      }),
    );

    const newTabId = uuid();
    const newTab: Tab = {
      id: newTabId,
      title: label,
      root: { type: "leaf", sessionId },
      activeSessionId: sessionId,
    };

    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTabId);
  };

  /** For good. */
  const endSession = useCallback((sessionId: string) => {
    dropDraft(sessionId);
    agents?.forgetSession(sessionId);
    if (NOT_A_SHELL.test(sessionId)) return;
    // The local or the remote server, whichever has it (remote-bridge knows)
    window.electron?.ipcRenderer.send(IPC.TERMINAL_CLOSE, sessionId);
    unregisterRemoteSession(sessionId);
    setSessions((prev) => {
      const next = new Map(prev);
      next.delete(sessionId);
      return next;
    });
  }, [agents]);

  const [closed, setClosed] = useState<Closed[]>([]);
  const closedRef = useRef(closed);
  const endedRef = useRef<SyncTab[][]>([]);

  const setGone = (next: Closed[]) => {
    closedRef.current = next;
    agents?.silence(next.flatMap(panesOf).map((leaf) => leaf.sessionId));
    setClosed(next);
  };

  /** Closed here, a session of the app goes on there, unless it was begun here and nobody has opened it at the computer. */
  const goesOnInApp = (id: string) => {
    const { inApp } = sessionsRef.current.get(id) ?? {};
    return !!inApp && !(inApp.isMadeHere && appSessions().some((one) => one.id === id && one.from));
  };

  /** Off the screen, with everything still running for as long as it can come back. */
  const setAside = (item: Omit<Closed, "id">) => {
    const aside = { ...item, id: uuid() };
    panesOf(aside).forEach((leaf) => goesOnInApp(leaf.sessionId) || agents?.stopAgent(leaf.sessionId));
    setGone([...closedRef.current, aside]);
    setTimeout(() => void letGo(aside.id), COMES_BACK_MS);
  };

  const letGo = async (id: string) => {
    const item = closedRef.current.find((c) => c.id === id);
    if (!item) return;
    const roots = [...item.tabs.map(({ tab }) => tab), ...(item.pane ? [{ title: "Terminal", root: item.pane.leaf }] : [])];
    const kept = await Promise.all(roots.map((tab) => snapshot(tab, tab.title)));
    if (!closedRef.current.includes(item)) return;
    setGone(closedRef.current.filter((c) => c !== item));
    endedRef.current = [...endedRef.current, kept].slice(-MOST_ENDED);
    panesOf(item).forEach((leaf) => endSession(leaf.sessionId));
  };

  const bringBack = async (id?: string) => {
    const item = id ? closedRef.current.find((c) => c.id === id) : closedRef.current.at(-1);
    if (item) {
      setGone(closedRef.current.filter((c) => c !== item));
      const place = uuid();
      const { show } = putBack(tabsRef.current, item, place);
      setTabs((prev) => putBack(prev, item, place).tabs);
      if (show) setActiveTabId(show);
      return;
    }
    if (id) return;
    const ended = endedRef.current.pop();
    if (!ended) return toast("There is nothing to bring back.");
    for (const tab of ended) await loadSavedTab(tab).catch((e: unknown) => toast(sayError(e)));
  };

  /** A page that goes away takes along what was closed. */
  useEffect(() => {
    const end = () => closedRef.current.flatMap(panesOf).forEach((leaf) => endSession(leaf.sessionId));
    window.addEventListener("pagehide", end);
    return () => window.removeEventListener("pagehide", end);
  }, [endSession]);

  /** Closing can be taken back for a moment, so it asks only about what would be gone after that. */
  const mayClose = async (count: number, sessionIds: string[]) => {
    const running = await Promise.all(
      sessionIds.map((id) => (goesOnInApp(id) ? null : agents?.getSessionSnapshot(id).isAgentRunning ? "The agent" : NOT_A_SHELL.test(id) ? null : runningProgram(id))),
    );
    const question = closeQuestion(count, unsavedChanges(sessionIds), running.filter((name) => name !== null));
    return !question || (confirmHandlerRef.current ?? window.confirm)(...question);
  };

  const removeTabs = (tabIds: string[], now = false) => {
    const before = tabsRef.current;
    const gone = before.flatMap((tab, index) => (tabIds.includes(tab.id) ? [{ tab, index }] : []));
    if (!gone.length) return;
    const left = before.filter((tab) => !tabIds.includes(tab.id));
    if (gone.some(({ tab }) => tab.id === pendingSettingsTabIdRef.current)) pendingSettingsTabIdRef.current = null;

    // Refs first: a second close may come before React has drawn this one
    tabsRef.current = left;
    tabHistoryRef.current = tabHistoryRef.current.filter((id) => left.some((tab) => tab.id === id));
    if (left.length && tabIds.includes(activeTabIdRef.current)) {
      // The session somebody was in before, or else the one that takes this place in the list
      const at = before.findIndex((tab) => tab.id === activeTabIdRef.current);
      activeTabIdRef.current = tabHistoryRef.current.pop() ?? left[Math.min(at, left.length - 1)].id;
      setActiveTabId(activeTabIdRef.current);
    }
    setTabs((prev) => prev.filter((tab) => !tabIds.includes(tab.id)));
    const sessions = gone.filter(({ tab }) => isSession(tab));
    if (now) sessions.flatMap(({ tab }) => leaves(tab.root)).forEach((leaf) => endSession(leaf.sessionId));
    else if (sessions.length) setAside({ tabs: sessions });
    if (!left.length) void openNext(new Set(gone.flatMap(({ tab }) => leaves(tab.root)).map((leaf) => leaf.sessionId)));
  };

  const closeTabs = async (tabIds: string[]) => {
    const panes = tabsRef.current.filter((tab) => tabIds.includes(tab.id)).flatMap((tab) => leaves(tab.root));
    if (await mayClose(tabIds.length, panes.map((leaf) => leaf.sessionId))) removeTabs(tabIds);
  };

  const selectTab = (tabId: string) => {
    setActiveTabId(tabId);
  };

  // Record tab-visit history from ACTIVATION CHANGES, not from selectTab —
  // settings/editor/new-tab/palette paths all set the active tab directly and
  // previously bypassed history, so "close settings" returned to a stale tab
  // (observed: tab 1 → settings → close → tab 5). One choke point catches
  // every path. The existence guard keeps just-closed tabs out of history.
  const prevActiveTabRef = useRef<string>("");
  // useLayoutEffect, not useEffect: the layout-persistence effect (defined
  // earlier in this component) snapshots tabHistoryRef in the SAME commit —
  // a passive effect here would record the visit after it was persisted,
  // leaving the saved history one switch stale across restarts.
  useLayoutEffect(() => {
    const prev = prevActiveTabRef.current;
    prevActiveTabRef.current = activeTabId;
    if (!prev || prev === activeTabId) return;
    if (!tabsRef.current.some((t) => t.id === prev)) return; // tab was closed
    const h = tabHistoryRef.current;
    const idx = h.indexOf(prev);
    if (idx !== -1) h.splice(idx, 1);
    h.push(prev);
    if (h.length > 50) h.shift();
  }, [activeTabId]);

  const reorderTabs = (fromIndex: number, toIndex: number) => {
    setTabs((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const getActiveTab = () => tabs.find((t) => t.id === activeTabId);

  // Split Logic
  const splitUserAction = async (direction: SplitDirection, opts?: SplitOptions) => {
    const tab = getActiveTab();
    if (!tab || !tab.activeSessionId) return;

    // Prevent split if settings active
    if (tab.activeSessionId === "settings") return;

    // Browser pane — a web view beside the current pane. No PTY session; the
    // leaf itself carries the content type and URL (same shape as browser tabs).
    if (opts?.kind === "browser") {
      const browserId = `browser-${uuid()}`;
      const targetId = tab.activeSessionId;
      const page: LayoutNode = { type: "leaf", sessionId: browserId, contentType: "browser", url: opts?.url ?? "", sourceSessionId: opts?.sourceSessionId };
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tab.id
            ? { ...t, root: splitBeside(t.root, targetId, page, direction), activeSessionId: browserId, maximizedSessionId: null }
            : t,
        ),
      );
      return;
    }

    const currentSession = sessions.get(tab.activeSessionId);
    const sessionConfig = currentSession?.aiConfig || aiService.getConfig();
    // Pane kind override — mixed pane types in one tab: a "local" pane beside
    // an SSH/remote one, or an SSH-profile pane beside a local one. Default
    // (no opts) keeps the existing behavior: clone the current session kind.
    const kind = opts?.kind;

    // Current session CWD — fetch fresh from server to avoid stale/truncated paths
    let cwd = currentSession?.cwd;
    try {
      const freshCwd = await window.electron?.ipcRenderer?.getCwd(tab.activeSessionId);
      if (freshCwd) cwd = freshCwd;
    } catch { /* fall back to cached cwd */ }

    const open = async (): Promise<Awaited<ReturnType<typeof shellBeside>> | null> => {
      if (kind && typeof kind === "object" && "sshProfileId" in kind) {
        const { sessionId: id, title } = await connectSavedHost(kind.sshProfileId);
        return { id, title, sshProfileId: kind.sshProfileId };
      }
      if (kind && typeof kind === "object" && "remoteConnectionId" in kind) {
        const machine = getActiveRemoteConnections().find((c) => c.id === kind.remoteConnectionId);
        if (!machine) throw new Error("That machine is no longer connected.");
        const { sessionId: id } = await createRemotePTY(kind.remoteConnectionId);
        return { id, title: new URL(machine.url).host || "Remote", remoteUrl: machine.url };
      }
      if ((kind === "local" || isHere(currentSession)) && isSshOnly()) return null; // Gateway mode: no local PTY
      if (kind === "local") return shellHere();
      return shellBeside(tab.activeSessionId!, cwd);
    };
    let made: Awaited<ReturnType<typeof open>>;
    try {
      made = await open();
    } catch (e) {
      return toast(`Could not connect: ${sayError(e)}`);
    }
    if (!made) return;
    const newSessionId = made.id;

    setSessions((prev) => new Map(prev).set(newSessionId, { ...made, cwd: kind ? undefined : cwd, aiConfig: sessionConfig }));

    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === activeTabId) {
          return {
            ...t,
            root: splitBeside(t.root, t.activeSessionId!, { type: "leaf", sessionId: newSessionId }, direction),
            activeSessionId: newSessionId, // focus new split
            maximizedSessionId: null, // new pane must be visible
          };
        }
        return t;
      }),
    );
  };

  const closePane = async (sessionId: string, now = false) => {
    if (!now && !(await mayClose(1, [sessionId]))) return;
    const tab = tabsRef.current.find((t) => subtreeContainsSession(t.root, sessionId));
    if (!tab) return;
    const after = removePaneFromTree(tab.root, sessionId);
    if (!after) return removeTabs([tab.id], now);

    const panes = leaves(tab.root);
    const at = panes.findIndex((l) => l.sessionId === sessionId);
    const beside = leaves(after)[Math.max(0, at - 1)].sessionId;
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tab.id
          ? {
            ...t,
            root: after,
            activeSessionId: t.activeSessionId === sessionId ? beside : t.activeSessionId,
            maximizedSessionId: t.maximizedSessionId === sessionId || countLeaves(after) < 2 ? null : t.maximizedSessionId,
          }
          : t,
      ),
    );
    if (now) endSession(sessionId);
    else setAside({ tabs: [], pane: { tabId: tab.id, leaf: panes[at], before: tab.root, after } });
  };

  /** One more time for a terminal of the app that this page shows already. */
  const showAgain = (sessionId: string) =>
    void showFromApp(sessionId).then(() => window.dispatchEvent(new CustomEvent("tron:terminalReattached", { detail: { sessionId } })), (error: unknown) => !isUnsure(error) && updateSession(sessionId, { exited: 0 }));

  /** The same values again change nothing, so nothing is drawn or saved again. */
  const updateSession = (sessionId: string, change: Partial<TerminalSession> | ((was: TerminalSession) => Partial<TerminalSession>)) =>
    setSessions((prev) => {
      const was = prev.get(sessionId);
      if (!was) return prev;
      const updates = typeof change === "function" ? change(was) : change;
      const same = (Object.keys(updates) as (keyof TerminalSession)[]).every((key) => was[key] === updates[key]);
      return same ? prev : new Map(prev).set(sessionId, { ...was, ...updates });
    });

  const updateSessionConfig = (sessionId: string, config: Partial<AIConfig>) => {
    const { inApp, aiConfig: was } = sessionsRef.current.get(sessionId) ?? {};
    updateSession(sessionId, ({ aiConfig }) => ({ aiConfig: { ...aiConfig!, ...config } }));
    const { provider, model } = config;
    if (!inApp || !provider || !model) return;
    // The agent runs there, with the models that are set up there.
    void actInApp(sessionId, "model", { provider, model }).then((taken) => {
      if (taken) return;
      updateSession(sessionId, { aiConfig: was });
      toast(`${shortName({ provider, name: model })} is not set up on the computer that this session is on.`);
    }, () => {});
  };

  const addInteraction = (sessionId: string, interaction: { role: "user" | "agent"; content: string; timestamp: number }) =>
    updateSession(sessionId, ({ interactions = [] }) => ({ interactions: [...interactions, interaction] }));

  const clearInteractions = (sessionId: string) =>
    updateSession(sessionId, { interactions: [], contextSummary: undefined, contextSummarySourceLength: undefined });

  const noteAttempt = (sessionId: string, now: Pick<Attempt, "toldAt" | "doneAt" | "isStuck" | "isCut">) =>
    updateSession(sessionId, ({ attempt }) => ({ attempt: attempt && { ...attempt, ...now } }));

  const markSessionDirty = (sessionId: string) => updateSession(sessionId, { dirty: true });

  const updateSplitSizes = (path: number[], newSizes: number[]) => {
    const updateAtPath = (node: LayoutNode, p: number[]): LayoutNode => {
      if (p.length === 0) {
        if (node.type === "split") return { ...node, sizes: newSizes };
        return node;
      }
      if (node.type === "split") {
        return {
          ...node,
          children: node.children.map((child, i) =>
            i === p[0] ? updateAtPath(child, p.slice(1)) : child,
          ),
        };
      }
      return node;
    };

    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId ? { ...t, root: updateAtPath(t.root, path) } : t,
      ),
    );
  };

  const focusSession = (sessionId: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId ? { ...t, activeSessionId: sessionId } : t,
      ),
    );
  };

  const revealSession = (sessionId: string) => {
    const tab = findTabBySession(sessionId);
    if (!tab) return;
    const covered = tab.maximizedSessionId && tab.maximizedSessionId !== sessionId;
    if (tab.activeSessionId !== sessionId || covered) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tab.id
            ? { ...t, activeSessionId: sessionId, maximizedSessionId: covered ? null : t.maximizedSessionId }
            : t,
        ),
      );
    }
    setActiveTabId(tab.id);
    giveKeysBack();
  };

  const startAgent = (folder: string, agent: Agent) => createTab(folder, { with: referenceToAgent(agent) });
  const goOnWith = async (past: Past) => {
    if (!past.openIn) return createTab(past.folder, { with: referenceTo(past), name: past.title });
    if (sessionsRef.current.has(past.openIn)) revealSession(past.openIn);
    else await openAppSession(past.openIn);
  };

  // A shell process died mid-session (crash, kill, memory pressure). Mark the
  // session so TerminalPane can show a restart overlay instead of leaving a
  // silent zombie pane that ignores input. SSH sessions are skipped — they
  // emit terminal.exit too but have their own reconnect overlay.
  useEffect(() => {
    if (!window.electron) return;
    const remove = window.electron.ipcRenderer.on(
      IPC.TERMINAL_EXIT,
      ({ id, exitCode }: { id: string; exitCode: number }) => {
        setSessions((prev) => {
          const session = prev.get(id);
          if (!session || session.sshProfileId) return prev; // pane closed / SSH
          const next = new Map(prev);
          next.set(id, { ...session, exited: exitCode ?? 0 });
          return next;
        });
      },
    );
    return remove;
  }, []);

  // A connection that was lost, and not a shell that ended, comes back in place by itself.
  // One that keeps dropping waits like one that cannot be reached.
  const lostAtRef = useRef(new Map<string, number>());
  useEffect(() => {
    return window.electron?.ipcRenderer?.on?.(IPC.SSH_STATUS_CHANGE, ({ sessionId, lost, goesOn }: { sessionId: string; lost?: boolean; goesOn?: boolean }) => {
      const session = sessionsRef.current.get(sessionId);
      if (!lost || !session?.sshProfileId || session.disconnected) return;
      const again = Date.now() - (lostAtRef.current.get(sessionId) ?? 0) < 60_000;
      lostAtRef.current.set(sessionId, Date.now());
      updateSession(sessionId, { disconnected: { ...(again ? recordConnectFailure(sessionId, new Error("The connection dropped again.")) : { connecting: true }), goesOn } });
    });
  }, []);

  /** Respawn a dead pane's PTY under the SAME session id — the mounted
   *  Terminal keeps its buffer and IPC wiring; the new shell's prompt simply
   *  appends. SSH panes have their own reconnect path. */
  const restartShell = async (sessionId: string, atHome = false) => {
    const session = sessionsRef.current.get(sessionId);
    if (!session || isOverSsh(session)) return;
    if (session.inApp && session.noShell) return window.electron!.ipcRenderer.invoke(IPC.APP_AGAIN, { sessionId, atHome }).then(() => {}, (error: unknown) => toast(sayError(error)));
    try {
      const connId = session.remoteUrl ? getRemoteConnectionId(sessionId) : null;
      if (session.remoteUrl && !connId) return;
      const { id, noShell }: Made = connId
        ? { id: (await createRemotePTY(connId, session.cwd, sessionId)).sessionId }
        : await createPTY({ cwd: session.cwd, reconnectId: sessionId, atHome, of: atHome ? undefined : session.noShell?.of });
      if (noShell?.why === "away" && session.noShell?.why === "away") return;
      if (noShell) updateSession(sessionId, { noShell });
      else if (id === sessionId) {
        updateSession(sessionId, { exited: null, noShell: undefined, reconnected: false, ...(atHome && { cwd: startedIn.current.get(id) }) });
        window.dispatchEvent(new CustomEvent("tron:terminalReattached", { detail: { sessionId } }));
      }
    } catch (err) {
      console.warn(`[Layout] restartShell failed for ${sessionId.slice(0, 8)}:`, err);
    }
  };

  const isLooking = useRef(false);
  const lookForFolders = useEffectEvent(async () => {
    if (isLooking.current) return;
    isLooking.current = true;
    await Promise.all([...sessions.values()].filter(({ inApp, noShell }) => noShell?.why === "away" && !inApp).map(({ id }) => restartShell(id)));
    isLooking.current = false;
  });
  const isAnyAway = [...sessions.values()].some(({ inApp, noShell }) => noShell?.why === "away" && !inApp);
  useEffect(() => {
    if (!isAnyAway) return;
    const look = () => void lookForFolders();
    const timer = setInterval(look, AWAY_MS);
    window.addEventListener("focus", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
    };
  }, [isAnyAway]);

  const toggleMaximizePane = (sessionId?: string) => {
    const tab = getActiveTab();
    if (!tab) return;
    const targetId = sessionId || tab.activeSessionId;
    if (!targetId) return;
    const next = tab.maximizedSessionId === targetId ? null : targetId;
    if (next && (countLeaves(tab.root) < 2 || !subtreeContainsSession(tab.root, targetId))) return;
    // Defer terminal fit() during the flex transition (same mechanism as
    // divider drags) so hidden panes never resize the PTY mid-animation.
    window.dispatchEvent(new Event("tron:splitDragStart"));
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tab.id
          ? { ...t, maximizedSessionId: next, activeSessionId: next ?? t.activeSessionId }
          : t,
      ),
    );
    setTimeout(() => window.dispatchEvent(new Event("tron:splitDragEnd")), 280);
  };

  /** `way`: whoever opens it goes there, or an agent has it below its own session or in a split beside it, and nobody is taken away. */
  const openFolder = async (besideId: string, cwd?: string, title?: string, way: "there" | "below" | "beside" = "there", attempt?: Attempt) => {
    const made = await shellBeside(besideId, cwd, attempt && referenceToAgent(attempt.agent));
    const sessionId = made.id;
    const named = { title: title ?? "Terminal", ...(title && { titleLocked: true }) };
    setSessions((prev) => new Map(prev).set(sessionId, { ...made, ...named, cwd, attempt, aiConfig: prev.get(besideId)?.aiConfig || aiService.getConfig() }));
    const root: LayoutNode = { type: "leaf", sessionId };
    if (way === "beside") {
      setTabs((prev) => prev.map((t) => (subtreeContainsSession(t.root, besideId) ? { ...t, root: splitBeside(t.root, besideId, root) } : t)));
      return sessionId;
    }
    const tab: Tab = { id: uuid(), ...named, root, activeSessionId: sessionId, ...(way === "below" && { openedBy: besideId }) };
    setTabs((prev) => {
      const at = prev.findIndex((t) => subtreeContainsSession(t.root, besideId));
      const next = at < 0 ? prev.length : prev.findIndex((t, i) => i > at && t.openedBy !== besideId);
      const place = way === "there" ? at + 1 : next < 0 ? prev.length : next;
      return at < 0 ? [...prev, tab] : [...prev.slice(0, place), tab, ...prev.slice(place)];
    });
    if (way === "there") setActiveTabId(tab.id);
    return sessionId;
  };

  /** A device wants a new terminal, or one more beside a session. It shows here as well, and nobody is taken there. */
  const openForDevice = async ({ from, cwd, id: newId, sessionId, of, machine }: DeviceWish) => {
    if (machine) {
      const { sessionId: id, ...config } = machine;
      await openSSH(id, config);
      addSSHTab(id, config, { sshProfileId: config.id, from });
      return { id };
    }
    if (sessionId) {
      const id = await openFolder(sessionId, cwd, undefined, "below");
      updateSession(id, { from });
      return { id };
    }
    const made = await shellHere(cwd, of, newId);
    if (made.noShell) throw new Error("No shell has started there.");
    const its = cwd ?? startedIn.current.get(made.id);
    setSessions((prev) => new Map(prev).set(made.id, { ...made, cwd: its, aiConfig: aiService.getConfig(), from }));
    setTabs((prev) => [...prev, { id: uuid(), title: "New Tab", root: { type: "leaf", sessionId: made.id }, activeSessionId: made.id }]);
    return { id: made.id, cwd: its };
  };

  /** Once somebody has opened it here it belongs here. Until then it goes when its shell ends, as on the device. */
  const settleBegun = useHandler(() => {
    const isFromDevice = (tab: Tab) => leaves(tab.root).filter(({ sessionId }) => sessions.get(sessionId)?.from);
    const front = tabs.find((tab) => tab.id === activeTabId);
    for (const { sessionId } of front ? isFromDevice(front) : []) updateSession(sessionId, { from: undefined });
    const over = tabs.filter((tab) => tab !== front && isFromDevice(tab).some(({ sessionId }) => sessions.get(sessionId)?.exited != null));
    if (over.length) removeTabs(over.map((tab) => tab.id), true);
  });
  useEffect(settleBegun, [tabs, activeTabId, sessions, settleBegun]);

  const canOpenBelow = async (sessionId: string) => {
    const { remoteUrl, sshProfileId, inApp } = sessions.get(sessionId) ?? {};
    if (inApp) return true;
    if (remoteUrl) return !!getRemoteConnectionId(sessionId);
    return sshProfileId ? signsInAlone(sshProfileId) : !isSshOnly();
  };

  /** Shows a file or a page beside a terminal, in the place of the one that was shown there before. Nobody loses the keys. */
  const showBeside = (besideId: string, what: { file: string } | { url: string }) => {
    const pane: LayoutNode = "url" in what
      ? { type: "leaf", sessionId: `browser-${uuid()}`, contentType: "browser", url: what.url, sourceSessionId: besideId }
      : { type: "leaf", sessionId: `editor-${uuid()}`, contentType: "editor", editorPath: what.file, sourceSessionId: besideId, machine: machineKey(sessionsRef.current.get(besideId)) };
    setTabs((prev) => prev.map((tab) => {
      if (!subtreeContainsSession(tab.root, besideId)) return tab;
      const before = leaves(tab.root).find((leaf) => leaf.contentType === pane.contentType && leaf.sourceSessionId === besideId);
      const root = (before && removePaneFromTree(tab.root, before.sessionId)) || tab.root;
      return { ...tab, root: splitBeside(root, besideId, pane), activeSessionId: tab.activeSessionId === before?.sessionId ? besideId : tab.activeSessionId };
    }));
  };

  /** Update tab title for the tab containing a given session */
  const renameTab = (sessionId: string, title: string, opts: { force?: boolean } = {}) => {
    // Defense-in-depth: if the tab title has been locked (user manually
    // renamed OR agent has generated an AI title for it), silently refuse
    // any non-forced rename. This catches auto-rename paths that forgot to
    // pre-check isTabTitleLocked — so a locked title stays locked across
    // splits, reconnects, and app restarts.
    if (!opts.force) {
      const locked = findTabBySession(sessionId)?.titleLocked === true;
      if (locked) return;
    }
    setTabs((prev) =>
      prev.map((t) =>
        t.activeSessionId === sessionId
          ? { ...t, title, ...(opts.force ? { titleLocked: true } : {}) }
          : t,
      ),
    );
    // Keep session title (and lock flag) in sync so it survives refresh
    setSessions((prev) => {
      const s = prev.get(sessionId);
      if (!s) return prev;
      const nextLocked = opts.force ? true : s.titleLocked;
      if (s.title === title && s.titleLocked === nextLocked) return prev;
      const next = new Map(prev);
      next.set(sessionId, { ...s, title, titleLocked: nextLocked });
      return next;
    });
  };

  /** Find the tab whose layout tree contains the given sessionId. */
  const findTabBySession = (sessionId: string): Tab | undefined => {
    const contains = (node: LayoutNode, sid: string): boolean => {
      if (node.type === "leaf") return node.sessionId === sid;
      return node.children.some((c) => contains(c, sid));
    };
    return tabsRef.current.find((t) => contains(t.root, sessionId));
  };

  /** Check whether the tab containing sessionId has its title locked. */
  const isTabTitleLocked = (sessionId: string): boolean => {
    const tab = findTabBySession(sessionId);
    return tab?.titleLocked === true;
  };

  const freeTabTitle = (sessionId: string): void => {
    const tab = findTabBySession(sessionId);
    if (!tab) return;
    setTabs((prev) => prev.map((t) => (t.id === tab.id ? { ...t, title: "Terminal", titleLocked: false } : t)));
    const inTab = new Set(leaves(tab.root).map((leaf) => leaf.sessionId));
    setSessions((prev) => new Map([...prev].map(([id, s]) => [id, inTab.has(id) ? { ...s, title: "Terminal", titleLocked: false } : s])));
  };

  /** Lock the tab title for the tab containing sessionId. */
  const lockTabTitle = (sessionId: string): void => {
    const tab = findTabBySession(sessionId);
    if (!tab) return;
    if (!tab.titleLocked) {
      setTabs((prev) =>
        prev.map((t) => (t.id === tab.id ? { ...t, titleLocked: true } : t)),
      );
    }
    // Also mark every session in this tab as locked so the flag survives
    // session-id churn (SSH replace, reconnect with new PTY, split panes).
    const sessionIds: string[] = [];
    const collect = (node: LayoutNode) => {
      if (node.type === "leaf") {
        if (node.sessionId) sessionIds.push(node.sessionId);
      } else {
        node.children.forEach(collect);
      }
    };
    collect(tab.root);
    setSessions((prev) => {
      let mutated = false;
      const next = new Map(prev);
      for (const sid of sessionIds) {
        const s = next.get(sid);
        if (s && !s.titleLocked) {
          next.set(sid, { ...s, titleLocked: true });
          mutated = true;
        }
      }
      return mutated ? next : prev;
    });
  };

  /** Duplicate an existing tab (copies configs + tab name, not history) */
  const duplicateTab = async (tabId: string) => {
    const tabToDuplicate = tabs.find((t) => t.id === tabId);
    if (!tabToDuplicate) return;

    // Helper: Clone a node tree, creating new sessions for leaf nodes
    const cloneNode = async (node: LayoutNode): Promise<LayoutNode> => {
      if (node.type === "leaf") {
        if (node.contentType === "settings") return { ...node };
        if (node.contentType && node.contentType !== "terminal") return { ...node, sessionId: `${node.contentType}-${uuid()}` };

        const oldSessionId = node.sessionId;
        const oldSession = sessions.get(oldSessionId);

        // Fetch fresh cwd from server to avoid stale/truncated paths
        let cwd = oldSession?.cwd;
        try {
          const freshCwd = await window.electron?.ipcRenderer?.getCwd(oldSessionId);
          if (freshCwd) cwd = freshCwd;
        } catch { /* fall back to cached cwd */ }

        const made = await shellBeside(oldSessionId, cwd);
        const title = made.sshProfileId ? made.title : oldSession?.title || "Terminal";
        // Copy configs only — not terminal/agent history
        setSessions((prev) => new Map(prev).set(made.id, { ...made, title, cwd, aiConfig: oldSession?.aiConfig || aiService.getConfig() }));
        return { ...node, sessionId: made.id };
      } else {
        const newChildren = await Promise.all(node.children.map(cloneNode));
        return { ...node, children: newChildren };
      }
    };

    let newRoot: LayoutNode;
    try {
      newRoot = await cloneNode(tabToDuplicate.root);
    } catch (e) {
      toast(`Could not open the copy: ${sayError(e)}`);
      return;
    }

    // Find first active session for the duplicated tab
    const findFirstSession = (n: LayoutNode): string => {
      if (n.type === "leaf") return n.sessionId;
      return findFirstSession(n.children[0]);
    };

    let activeSessionId = "settings";
    try {
      activeSessionId = findFirstSession(newRoot);
    } catch { }

    const newTabId = uuid();
    const newTab: Tab = {
      id: newTabId,
      title: `${tabToDuplicate.title} (Copy)`,
      titleLocked: tabToDuplicate.titleLocked,
      root: newRoot,
      activeSessionId,
    };

    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTabId); // Focus the duplicated tab immediately
  };

  const snapshot = async (tab: Pick<Tab, "title" | "titleLocked" | "root">, name: string): Promise<SyncTab> => {
    const kept: SyncTab = {
      id: uuid(),
      name,
      savedAt: Date.now(),
      tab: { title: tab.title, titleLocked: tab.titleLocked, root: tab.root },
      sessions: {},
      agentState: {},
    };
    for (const { sessionId } of leaves(tab.root)) {
      const session = sessionsRef.current.get(sessionId);
      if (session) {
        const { title, cwd, aiConfig, interactions, contextSummary, contextSummarySourceLength, sshProfileId, remoteUrl } = session;
        const terminalHistory = (await leftBy(sessionId)) || undefined;
        kept.sessions[sessionId] = { title, cwd, aiConfig, interactions, contextSummary, contextSummarySourceLength, sshProfileId, remoteUrl, terminalHistory };
      }
      const conversation = agents?.getSessionPersistable(sessionId);
      if (conversation) kept.agentState[sessionId] = conversation;
    }
    return kept;
  };

  const saveTab = async (tabId: string, name: string) => {
    const tab = tabsRef.current.find((t) => t.id === tabId);
    if (!tab) return;
    if (leaves(tab.root).some(({ sessionId }) => sessionsRef.current.get(sessionId)?.inApp?.machine)) throw new Error("This session belongs to the app. Save it there.");
    const entry = await snapshot(tab, name);
    await editSavedTabs((saved) => {
      const taken = new Set(saved.map((t) => t.name));
      for (let n = 2; taken.has(entry.name); n++) entry.name = `${name} ${n}`;
      return [...saved, entry];
    });
  };

  /** Load a saved tab snapshot, creating fresh PTY sessions with restored state. */
  const loadSavedTab = async (saved: SyncTab) => {
    const newIds = new Map<string, string>();

    const recreateNode = async (node: LayoutNode): Promise<LayoutNode | null> => {
      if (node.type === "split") {
        const children = (await Promise.all(node.children.map(recreateNode))).filter((c) => c !== null);
        return children.length ? { ...node, children } : null;
      }
      const { contentType, sessionId: oldId } = node;
      if (contentType === "settings") return node;
      if (contentType && contentType !== "terminal") return { ...node, sessionId: `${contentType}-${uuid()}` };
      const info = saved.sessions[oldId];
      const elsewhere = !!info?.sshProfileId || !!info?.remoteUrl;
      if (!elsewhere && isSshOnly()) return null;

      // A pane on another machine opens at once with its old output, then connects like any pane that lost its machine.
      const { id: newId, ...made }: Made = info?.sshProfileId ? { id: `ssh-${uuid()}` } : elsewhere ? { id: uuid() } : await createPTY({ cwd: info?.cwd, of: oldId });
      newIds.set(oldId, newId);
      if (info?.terminalHistory && !elsewhere) await putAbove(newId, info.terminalHistory);
      setSessions((prev) =>
        new Map(prev).set(newId, {
          id: newId,
          title: info?.title || "Terminal",
          cwd: info?.cwd,
          aiConfig: info?.aiConfig || aiService.getConfig(),
          interactions: info?.interactions || [],
          contextSummary: info?.contextSummary,
          contextSummarySourceLength: info?.contextSummarySourceLength,
          sshProfileId: info?.sshProfileId,
          remoteUrl: info?.remoteUrl,
          inApp: fromApp.current.get(newId),
          pendingHistory: info?.terminalHistory,
          disconnected: elsewhere ? { connecting: true } : undefined,
          ...stateOf({ id: newId, ...made }),
        }),
      );
      const agent = saved.agentState[oldId];
      if (agent) agents?.restoreSession(newId, agent);
      return { ...node, sessionId: newId };
    };

    // Pages and editors go on belonging to the terminal they were opened from.
    const relink = (node: LayoutNode): LayoutNode => {
      if (node.type === "split") return { ...node, children: node.children.map(relink) };
      const source = newIds.get(node.sourceSessionId ?? "");
      return source ? { ...node, sourceSessionId: source } : node;
    };

    const recreated = await recreateNode(saved.tab.root);
    if (!recreated) throw new Error("Only sessions on an SSH machine can be opened here.");
    const root = relink(recreated);
    const id = uuid();
    setTabs((prev) => [
      ...prev,
      { id, title: saved.tab.title, titleLocked: saved.tab.titleLocked, root, activeSessionId: leaves(root)[0].sessionId },
    ]);
    setActiveTabId(id);
  };

  const activeSessionId = getActiveTab()?.activeSessionId || null;
  const maximizedSessionId = getActiveTab()?.maximizedSessionId || null;
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;

  // The shell says at its prompt where it is, also in a session that nobody looks at.
  useEffect(() => subscribeBlocks((id, blocks) => {
    const last = blocks.at(-1);
    if (last && !last.open && last.cwd) updateSession(id, { cwd: last.cwd });
  }), []);

  // While something runs there is no prompt, so the session in front is asked every 3 seconds (with in-flight guard)
  const cwdInFlightRef = useRef(new Set<string>());

  const refreshCwd = useCallback(async (sessionId?: string) => {
    const sid = sessionId || activeSessionId;
    if (!sid || sid === "settings" || !window.electron) return;
    if (cwdInFlightRef.current.has(sid)) return;
    cwdInFlightRef.current.add(sid);
    try {
      const cwd = await window.electron.ipcRenderer.getCwd(sid);
      if (cwd) updateSession(sid, { cwd });
    } catch (e) {
      console.warn("Error polling CWD:", e);
    } finally {
      cwdInFlightRef.current.delete(sid);
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (!activeSessionId || activeSessionId === "settings" || !window.electron)
      return;

    refreshCwd();
    const interval = setInterval(refreshCwd, 3000);
    return () => {
      clearInterval(interval);
      // What was typed last may still take it somewhere else.
      setTimeout(refreshCwd, 1000, activeSessionId);
    };
  }, [activeSessionId, refreshCwd]);

  // Styled confirm handler — App.tsx registers a modal-based one via setConfirmHandler
  const confirmHandlerRef = useRef<((message: string, description?: string) => Promise<boolean>) | null>(null);
  const setConfirmHandler = useCallback((handler: (message: string, description?: string) => Promise<boolean>) => {
    confirmHandlerRef.current = handler;
  }, []);

  const closeActivePane = () => {
    const pane = getActiveTab()?.activeSessionId;
    if (pane) void closePane(pane);
  };

  /** Swap a pane's session id in place (sessions map + every tab's layout). */
  const swapSessionId = (oldId: string, newId: string, patch: Partial<TerminalSession> = {}) => {
    setSessions((prev) => {
      const session = prev.get(oldId);
      if (!session) return prev;
      const next = new Map(prev);
      next.delete(oldId);
      next.set(newId, { ...session, ...patch, id: newId });
      return next;
    });
    const replaceNode = (node: LayoutNode): LayoutNode => {
      if (node.type === "leaf") return node.sessionId === oldId ? { ...node, sessionId: newId } : node;
      return { ...node, children: node.children.map(replaceNode) };
    };
    setTabs((prev) =>
      prev.map((tab) =>
        subtreeContainsSession(tab.root, oldId)
          ? {
            ...tab,
            root: replaceNode(tab.root),
            activeSessionId: tab.activeSessionId === oldId ? newId : tab.activeSessionId,
            maximizedSessionId: tab.maximizedSessionId === oldId ? newId : tab.maximizedSessionId,
          }
          : tab,
      ),
    );
  };

  /** Reconnect an SSH pane under its SAME id — the mounted Terminal keeps its buffer. */
  const connectSSHInPlace = async (sessionId: string) => {
    const session = sessionsRef.current.get(sessionId);
    if (!session?.sshProfileId) throw new Error("Not an SSH session");
    return connectSavedHost(session.sshProfileId, sessionId);
  };

  /** Re-create a remote-server pane's PTY, asking the server to keep its id. */
  const connectRemoteInPlace = async (sessionId: string): Promise<{ sessionId: string } & ShellThere> => {
    const url = sessionsRef.current.get(sessionId)?.remoteUrl;
    if (!url) throw new Error("Not a remote session");
    const connId = getRemoteConnectionId(sessionId)
      ?? getActiveRemoteConnections().find((c) => c.url === url)?.id
      ?? await connectRemote(url);
    return createRemotePTY(connId, sessionsRef.current.get(sessionId)?.cwd, sessionId);
  };

  /** One reconnect attempt for a disconnected pane. Auto-retries skip manual-only panes. */
  const attemptReconnect = useCallback(async (sessionId: string, manual = false) => {
    const session = sessionsRef.current.get(sessionId);
    const state = session?.disconnected;
    if (!state || reconnectInFlightRef.current.has(sessionId) || (state.manualOnly && !manual)) return;
    // The app does that by itself.
    if (session.inApp) return manual ? window.electron!.ipcRenderer.invoke(IPC.APP_AGAIN, { sessionId }).then(() => {}, (error: unknown) => toast(sayError(error))) : undefined;
    reconnectInFlightRef.current.add(sessionId);
    updateSession(sessionId, { disconnected: { ...state, connecting: true } });
    try {
      const { sessionId: liveId, isNew, goesOn } = await withTimeout(
        session.sshProfileId ? connectSSHInPlace(sessionId) : connectRemoteInPlace(sessionId),
        20_000,
        "Reconnect",
      );
      reconnectFailuresRef.current.delete(sessionId);
      reconnectedAtRef.current.set(liveId, Date.now());
      if (session.pendingHistory && isNew !== false) await putAbove(liveId, session.pendingHistory);
      if (liveId === sessionId) {
        updateSession(sessionId, { disconnected: null, pendingHistory: undefined });
        window.dispatchEvent(new CustomEvent("tron:terminalReattached", { detail: { sessionId, shell: session.sshProfileId ? { isNew, goesOn } : undefined } }));
      } else {
        agents?.moveSession(sessionId, liveId);
        swapSessionId(sessionId, liveId, { disconnected: null });
      }
    } catch (err) {
      console.warn(`[Layout] Reconnect failed for ${sessionId.slice(0, 12)}:`, err);
      updateSession(sessionId, { disconnected: recordConnectFailure(sessionId, err, !!session.sshProfileId) });
    } finally {
      reconnectInFlightRef.current.delete(sessionId);
    }
  }, [agents]);

  const reconnectSession = useCallback(async (sessionId: string) => {
    const session = sessionsRef.current.get(sessionId);
    if (!session?.disconnected?.signIn) return attemptReconnect(sessionId, true);
    if (session.remoteUrl) return void window.dispatchEvent(new CustomEvent("tron:open-remote-modal", { detail: { url: session.remoteUrl, resume: true } }));
    window.dispatchEvent(new CustomEvent("tron:open-ssh-modal", { detail: { profileId: session.sshProfileId, resume: true, error: session.disconnected.error } }));
  }, [attemptReconnect]);

  /** Signed in again: the sessions that were lost there come back, or a new one opens. */
  const resumeRemote = async (url: string, signal?: AbortSignal) => {
    const lost = [...sessionsRef.current].flatMap(([id, s]) => (s.disconnected && s.remoteUrl === url ? [id] : []));
    if (!lost.length) return createRemoteTab(url, signal);
    for (const id of lost) await attemptReconnect(id, true);
  };

  useEffect(() => {
    const shutOut = (e: Event) => {
      const { sessionIds, error } = (e as CustomEvent<{ sessionIds: string[]; error: Error }>).detail;
      for (const id of sessionIds) updateSession(id, { disconnected: recordConnectFailure(id, error) });
    };
    window.addEventListener("tron:remote-shut-out", shutOut);
    return () => window.removeEventListener("tron:remote-shut-out", shutOut);
  }, []);

  const resumeSSH = async (config: SSHConnectionConfig, signal?: AbortSignal) => {
    const lost = [...sessionsRef.current].flatMap(([id, s]) => (s.disconnected && s.sshProfileId === config.id ? [id] : []));
    if (!lost.length) return createSSHTab(config, signal);
    for (const id of lost) {
      const shell = await openSSH(id, config, signal);
      reconnectFailuresRef.current.delete(id);
      updateSession(id, { disconnected: null });
      window.dispatchEvent(new CustomEvent("tron:terminalReattached", { detail: { sessionId: id, shell } }));
    }
  };

  const reconnectAll = useCallback(() => {
    for (const [id, session] of sessionsRef.current) {
      if (session.disconnected) attemptReconnect(id, true);
    }
  }, [attemptReconnect]);

  // Background retry for disconnected panes: exponential backoff per pane,
  // and an immediate round when the network comes back.
  const hasDisconnected = Array.from(sessions.values()).some((s) => s.disconnected);
  useEffect(() => {
    if (!hasDisconnected) return;
    const tick = () => {
      const now = Date.now();
      for (const [id, session] of sessionsRef.current) {
        if (session.disconnected && now >= (reconnectFailuresRef.current.get(id)?.nextAt ?? 0)) {
          attemptReconnect(id);
        }
      }
    };
    const onOnline = () => {
      for (const entry of reconnectFailuresRef.current.values()) entry.nextAt = 0;
      tick();
    };
    tick();
    const timer = setInterval(tick, 1000);
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [hasDisconnected, attemptReconnect]);

  // What the app says of its sessions on other computers holds here too.
  const followApp = useHandler(() => {
    if (!isListed()) return;
    const inApp = new Map(appSessions().map((one) => [one.id, one]));
    for (const [id, shown] of sessionsRef.current) {
      if (!shown.inApp || shown.isStarting) continue;
      const it = inApp.get(id);
      const isOver = shown.exited != null;
      if (!it) {
        if (!isOver) updateSession(id, { exited: 0, disconnected: null });
        continue;
      }
      if (JSON.stringify(shown.inApp.machine) !== JSON.stringify(it.machine)) updateSession(id, { inApp: { ...shown.inApp, machine: it.machine } });
      const disconnected = it.away === undefined ? null : it.away ? { goesOn: true, manualOnly: true, error: it.away } : { goesOn: true, connecting: true };
      if (JSON.stringify(shown.disconnected ?? null) !== JSON.stringify(disconnected)) updateSession(id, { disconnected });
      if (JSON.stringify(shown.noShell) !== JSON.stringify(it.noShell)) updateSession(id, stateOf(it));
      if (!isOver || it.noShell) continue;
      // The app has another shell there now, under the same name.
      updateSession(id, { exited: null });
      showAgain(id);
    }
  });
  useEffect(() => {
    if (isHydrated) followApp();
    return watchAppSessions(followApp);
  }, [isHydrated, followApp]);

  /** Reconnect an SSH session using its stored profile (same session id). */
  const reconnectSSH = useCallback(async (sessionId: string) => {
    if (sessionsRef.current.get(sessionId)?.disconnected) return attemptReconnect(sessionId, true);
    if (reconnectInFlightRef.current.has(sessionId)) return;
    reconnectInFlightRef.current.add(sessionId);
    try {
      const shell = await connectSSHInPlace(sessionId);
      reconnectedAtRef.current.set(sessionId, Date.now());
      // The main process may have said meanwhile that the old connection is gone.
      updateSession(sessionId, { disconnected: null });
      window.dispatchEvent(new CustomEvent("tron:terminalReattached", { detail: { sessionId, shell } }));
    } catch (err) {
      updateSession(sessionId, { disconnected: recordConnectFailure(sessionId, err, true) });
    } finally {
      reconnectInFlightRef.current.delete(sessionId);
    }
  }, [attemptReconnect]);

  const responsiveCheckInFlightRef = useRef(new Set<string>());
  const responsiveCheckLastAtRef = useRef(new Map<string, number>());

  const ensureActiveSessionResponsive = useCallback(async (sessionId?: string | null) => {
    const sid = sessionId || activeSessionIdRef.current;
    if (!sid || sid === "settings" || sid.startsWith("ssh-connect") || sid.startsWith("browser-") || sid.startsWith("editor-") || sid.startsWith("pixel-agents")) return;
    const session = sessionsRef.current.get(sid);
    if (!session || session.disconnected) return; // retry loop owns disconnected panes
    if (!session.remoteUrl && !session.sshProfileId) return;

    const now = Date.now();
    const last = responsiveCheckLastAtRef.current.get(sid) ?? 0;
    if (now - last < 5000 || responsiveCheckInFlightRef.current.has(sid)) return;
    responsiveCheckLastAtRef.current.set(sid, now);
    responsiveCheckInFlightRef.current.add(sid);
    /** An answer about the connection from before a reconnect says nothing about the new one. */
    const reconnect = async () => {
      if ((reconnectedAtRef.current.get(sid) ?? 0) < now) await reconnectSSH(sid);
    };

    try {
      if (session.remoteUrl) {
        await reviveRemoteSession(sid, session.cwd);
        return;
      }

      if (session.sshProfileId) {
        const ipc = window.electron?.ipcRenderer;
        if (!ipc) return;
        const exists = await withTimeout(
          ipc.invoke(IPC.TERMINAL_SESSION_EXISTS, sid),
          2500,
          "SSH session check",
        ).catch(() => false);
        if (!exists) return void (await reconnect());

        const ping = await withTimeout(
          ipc.invoke(IPC.TERMINAL_EXEC, {
            sessionId: sid,
            command: "printf __TRON_PING__",
          }),
          6000,
          "SSH ping",
        ).catch(() => null);
        if (!ping || ping.exitCode !== 0 || !String(ping.stdout || "").includes("__TRON_PING__")) await reconnect();
      }
    } finally {
      responsiveCheckInFlightRef.current.delete(sid);
    }
  }, [reconnectSSH]);

  useEffect(() => {
    ensureActiveSessionResponsive(activeSessionId);
  }, [activeSessionId, ensureActiveSessionResponsive]);

  useEffect(() => {
    const check = () => ensureActiveSessionResponsive(activeTabIdRef.current ? activeSessionIdRef.current : null);
    const onVisibility = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ensureActiveSessionResponsive]);

  // Keyboard Shortcuts (customizable via hotkey system)
  // In web mode, Cmd+W/Cmd+D/Cmd+Shift+D conflict with browser shortcuts
  // (close tab, bookmark, etc.) so we only register them in Electron.
  const { hotkeys } = useConfig();
  const isElectron = isElectronApp();
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (matchesHotkey(e, hotkeys.newTab)) {
        e.preventDefault();
        createTab();
        return;
      }
      if (isElectron && matchesHotkey(e, hotkeys.closeTab)) {
        e.preventDefault();
        closeActivePane();
        return;
      }
      if (isElectron && !e.defaultPrevented && matchesHotkey(e, hotkeys.bringBack)) {
        e.preventDefault();
        void bringBack();
        return;
      }
      if (isElectron && matchesHotkey(e, hotkeys.splitHorizontal)) {
        e.preventDefault();
        splitUserAction("horizontal");
        return;
      }
      if (isElectron && matchesHotkey(e, hotkeys.splitVertical)) {
        e.preventDefault();
        splitUserAction("vertical");
        return;
      }

      const indexBindings: Array<[string, number]> = [
        [hotkeys.switchTab1, 1],
        [hotkeys.switchTab2, 2],
        [hotkeys.switchTab3, 3],
        [hotkeys.switchTab4, 4],
        [hotkeys.switchTab5, 5],
        [hotkeys.switchTab6, 6],
        [hotkeys.switchTab7, 7],
        [hotkeys.switchTab8, 8],
        [hotkeys.switchTab9, 9],
        [hotkeys.switchTabLast, 0],
      ];
      for (const [combo, digit] of indexBindings) {
        if (combo && matchesHotkey(e, combo)) {
          const listed = groupTabs(tabsRef.current, sessionsRef.current).flatMap((g) => g.tabs);
          const target = selectTabByIndex(listed, digit);
          if (target) {
            e.preventDefault();
            setActiveTabId(target.id);
          }
          return;
        }
      }

      // Tab search palette (Cmd+Shift+P by default) — dispatched globally
      // so any mounted listener (App.tsx) can open the palette overlay.
      if (hotkeys.tabSearch && matchesHotkey(e, hotkeys.tabSearch)) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("tron:openTabSearch"));
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    // Handle Menu IPC (Electron menu accelerators — always fire regardless of hotkey config)
    if (window.electron) {
      const removeCloseListener = window.electron.ipcRenderer.on(
        IPC.MENU_CLOSE_TAB,
        () => {
          closeActivePane();
        },
      );
      const removeCreateListener = window.electron.ipcRenderer.on(
        IPC.MENU_CREATE_TAB,
        () => {
          createTab();
        },
      );
      const removeBringBackListener = window.electron.ipcRenderer.on(IPC.MENU_BRING_BACK, () => void bringBack());

      return () => {
        removeCloseListener();
        removeBringBackListener();
        removeCreateListener();
        window.removeEventListener("keydown", handleKeyDown);
      };
    }

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [tabs, activeTabId, sessions, closeActivePane, createTab, hotkeys]);

  const openFolders = useEffectEvent(async () => {
    const folders = (await window.electron?.ipcRenderer.invoke(IPC.APP_TAKE_FOLDERS).catch(() => [])) as string[];
    for (const folder of folders ?? []) await createTab(folder);
  });
  useEffect(() => {
    if (!isHydrated || !isElectronApp()) return;
    void openFolders();
    return window.electron!.ipcRenderer.on(IPC.APP_OPEN_FOLDERS, () => void openFolders());
  }, [isHydrated]);

  return (
    <LayoutContext.Provider
      value={{
        tabs,
        activeTabId,
        sessions,
        activeSessionId,
        createTab: (cwd) => createTab(cwd),
        startAgent,
        goOnWith,
        createTabOnMachineOf,
        openAppSession,
        closeTabs,
        closed,
        bringBack,
        letGo,
        selectTab,
        splitUserAction,
        closePane,
        updateSessionConfig,
        updateSession,
        markSessionDirty,
        updateSplitSizes,
        openSettingsTab,
        openBrowserTab,
        setPaneUrl,
        openEditorTab,
        openEditorSplit,
        createRemoteTab,
        reorderTabs,
        focusSession,
        revealSession,
        maximizedSessionId,
        toggleMaximizePane,
        renameTab,
        openFolder,
        noteAttempt,
        openForDevice,
        canOpenBelow,
        showBeside,
        isTabTitleLocked,
        lockTabTitle,
        freeTabTitle,
        duplicateTab,
        createSSHTab,
        addInteraction,
        clearInteractions,
        discardPersistedLayout,
        saveTab,
        loadSavedTab,
        isHydrated,
        serverDisconnected,
        setConfirmHandler,
        refreshCwd,
        reconnectSSH,
        resumeSSH,
        resumeRemote,
        reconnectSession,
        reconnectAll,
        restartShell,
      }}
    >
      {children}
    </LayoutContext.Provider>
  );
};
