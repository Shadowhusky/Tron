import { useEffect, useMemo, useState } from "react";
import type { PaletteAction } from "../components/ui/CommandPalette";
import { useAgentContext } from "../contexts/AgentContext";
import { useConfig } from "../contexts/ConfigContext";
import { useLayout } from "../contexts/LayoutContext";
import { useTheme } from "../contexts/ThemeContext";
import { isSshOnly } from "../services/mode";
import { disconnectRemote, getActiveRemoteConnections } from "../services/remote-bridge";
import type { SSHConnectionConfig } from "../types";
import { openOutside } from "../utils/openOutside";
import type { FocusDirection } from "../utils/paneNav";
import { isHere } from "../utils/machines";
import { extractFilename, isElectronApp } from "../utils/platform";
import { formatHotkey } from "./useHotkey";

interface Options {
  /** Saved SSH machines are read again each time the palette opens. */
  open: boolean;
  onConnect: () => void;
  onOpenSaved: () => void;
  onOpenPast: () => void;
  onStart: () => void;
  onSave: (tabId: string) => void;
  onSetup: () => void;
  onTutorial: () => void;
  onToggleSidebar: () => void;
  onToggleBox: () => void;
  onOverview: () => void;
  onNext: () => void;
  focusPane: (direction: FocusDirection) => void;
}

const send = (name: string, detail?: unknown) => () => window.dispatchEvent(new CustomEvent(name, { detail }));

export function usePaletteActions(options: Options): PaletteAction[] {
  const { open, onConnect, onOpenSaved, onOpenPast, onStart, onSave, onSetup, onTutorial, onToggleSidebar, onToggleBox, onOverview, onNext, focusPane } = options;
  const {
    activeTabId, activeSessionId, sessions, maximizedSessionId,
    createTab, closeTabs, bringBack, duplicateTab, closePane, splitUserAction, toggleMaximizePane, openBrowserTab, openSettingsTab,
  } = useLayout();
  const { hotkeys, config } = useConfig();
  const hidesBox = !!config.hidePanelInput;
  const { setTheme } = useTheme();
  const { stopAgentForSession } = useAgentContext();
  const [hosts, setHosts] = useState<SSHConnectionConfig[]>([]);

  useEffect(() => {
    if (!open) return;
    Promise.resolve(window.electron?.ipcRenderer?.invoke("ssh.profiles.read"))
      .then((found) => setHosts(Array.isArray(found) ? found : []))
      .catch(() => {});
  }, [open]);

  return useMemo(() => {
    if (!open) return [];
    const key = (action: string) => formatHotkey(hotkeys[action] || "");
    const ipc = window.electron?.ipcRenderer;
    const remotes = getActiveRemoteConnections().map((c) => ({ id: c.id, host: new URL(c.url).host }));
    const session = activeSessionId ? sessions.get(activeSessionId) : undefined;
    const onTerminal = !!activeSessionId && !!session && !activeSessionId.startsWith("ssh-connect");
    const local = isHere(session);

    const splits = [
      ...(isSshOnly() ? [] : [{ key: "local", name: "this computer", kind: "local" as const }]),
      ...hosts.map((h) => ({ key: h.id, name: h.name || `${h.username}@${h.host}`, kind: { sshProfileId: h.id } })),
      ...remotes.map((r) => ({ key: r.id, name: r.host, kind: { remoteConnectionId: r.id } })),
      { key: "browser", name: "a web page", kind: "browser" as const },
    ];

    const actions: (PaletteAction | false | undefined)[] = [
      { id: "new", label: "New session", hint: key("newTab"), section: "Sessions and panes", run: () => void createTab() },
      !isSshOnly() && { id: "start-agent", label: "Start an agent in a project", section: "Sessions and panes", run: onStart },
      onTerminal && local && !isSshOnly() && { id: "two", label: "Let two agents try something", section: "Sessions and panes", run: send("tron:letTwoTry", { sessionId: activeSessionId }) },
      { id: "overview", label: "See every session", hint: key("overview"), section: "Sessions and panes", run: onOverview },
      { id: "next-calling", label: "Go to the session that waits for you", hint: key("nextCalling"), section: "Sessions and panes", run: onNext },
      { id: "connect", label: "Connect a machine", section: "Sessions and panes", run: onConnect },
      { id: "browser", label: "Open a web page", section: "Sessions and panes", run: () => openBrowserTab() },
      isElectronApp() && !!activeSessionId?.startsWith("browser-") && { id: "point", label: "Point at something in this page", hint: key("pointAt"), section: "Sessions and panes", run: send("tron:point", { sessionId: activeSessionId }) },
      { id: "saved", label: "Saved sessions", section: "Sessions and panes", run: onOpenSaved },
      !isSshOnly() && { id: "past", label: "Go on with a past conversation", section: "Sessions and panes", run: onOpenPast },
      { id: "rename", label: "Rename this session", section: "Sessions and panes", run: send("tron:renameActiveTab") },
      { id: "duplicate", label: "Duplicate this session", section: "Sessions and panes", run: () => void duplicateTab(activeTabId) },
      { id: "save", label: "Save this session for later", section: "Sessions and panes", run: () => onSave(activeTabId) },
      { id: "close", label: "Close this session", hint: key("closeTab"), section: "Sessions and panes", run: () => void closeTabs([activeTabId]) },
      { id: "bring-back", label: "Bring back what was closed last", hint: key("bringBack"), section: "Sessions and panes", run: () => void bringBack() },
      { id: "split-right", label: "Split to the right", hint: key("splitHorizontal"), section: "Sessions and panes", run: () => void splitUserAction("horizontal") },
      { id: "split-down", label: "Split downwards", hint: key("splitVertical"), section: "Sessions and panes", run: () => void splitUserAction("vertical") },
      ...splits.flatMap((s) => [
        { id: `split-${s.key}-h`, label: `Split with ${s.name}`, section: "Sessions and panes", run: () => void splitUserAction("horizontal", { kind: s.kind }) },
        { id: `split-${s.key}-v`, label: `Split with ${s.name}, below`, section: "Sessions and panes", run: () => void splitUserAction("vertical", { kind: s.kind }) },
      ]),
      ...(activeSessionId
        ? [
            { id: "maximise", label: maximizedSessionId ? "Show all panes" : "Fill the window with this pane", hint: key("maximizePane"), section: "Sessions and panes", run: () => toggleMaximizePane(activeSessionId) },
            { id: "close-pane", label: "Close this pane", section: "Sessions and panes", run: () => void closePane(activeSessionId) },
            ...(["left", "right", "up", "down"] as const).map((d) => ({
              id: `focus-${d}`,
              label: { left: "Go to the pane on the left", right: "Go to the pane on the right", up: "Go to the pane above", down: "Go to the pane below" }[d],
              hint: key({ left: "focusPaneLeft", right: "focusPaneRight", up: "focusPaneUp", down: "focusPaneDown" }[d]),
              section: "Sessions and panes",
              run: () => focusPane(d),
            })),
          ]
        : []),
      ...remotes.map((r) => ({ id: `leave-${r.id}`, label: `Disconnect ${r.host}`, section: "Sessions and panes", run: () => disconnectRemote(r.id) })),

      onTerminal && { id: "thread", label: "Show or hide the conversation", hint: key("toggleOverlay"), section: "Agent", run: send("tron:toggleAgent") },
      onTerminal && { id: "find-said", label: "Find in the conversation", hint: key("find"), section: "Agent", run: send("tron:find", { sessionId: activeSessionId, place: "thread" }) },
      onTerminal && { id: "explain", label: "Explain what is on screen", section: "Agent", run: send("tron:assist", { sessionId: activeSessionId, action: "explain" }) },
      onTerminal && { id: "review", label: "Review my changes", section: "Agent", run: send("tron:assist", { sessionId: activeSessionId, action: "review" }) },
      onTerminal && { id: "stop", label: "Stop the agent", hint: key("stopAgent"), section: "Agent", run: () => stopAgentForSession(activeSessionId!) },

      onTerminal && { id: "find", label: "Find in the terminal", hint: key("find"), section: "Terminal", run: send("tron:find", { sessionId: activeSessionId, place: "terminal" }) },
      onTerminal && { id: "clear", label: "Clear the terminal", hint: key("clearTerminal"), section: "Terminal", run: send("tron:clearTerminal", { sessionId: activeSessionId }) },
      onTerminal && { id: "prev", label: "Go to the previous command", hint: key("jumpPrevCommand"), section: "Terminal", run: send("tron:jumpCommand", { sessionId: activeSessionId, dir: -1 }) },
      onTerminal && { id: "next", label: "Go to the next command", hint: key("jumpNextCommand"), section: "Terminal", run: send("tron:jumpCommand", { sessionId: activeSessionId, dir: 1 }) },
      { id: "input", label: hidesBox ? "Bring back the box you type in" : "Put away the box you type in", hint: key("togglePanelChrome"), section: "Terminal", run: onToggleBox },
      onTerminal && !!session?.sshProfileId && !isSshOnly() && { id: "forward", label: "Forward a port", section: "Terminal", run: send("tron:openPortForwards", { sessionId: activeSessionId }) },
      onTerminal && local && isElectronApp() && !!session?.cwd && {
        id: "reveal",
        label: `Open the folder ${extractFilename(session.cwd)}`,
        section: "Terminal",
        run: () => void openOutside(session.cwd!),
      },

      { id: "sidebar", label: "Show or hide the sidebar", hint: key("toggleSidebar"), section: "Tron", run: onToggleSidebar },
      { id: "settings", label: "Settings", hint: key("openSettings"), section: "Tron", run: () => openSettingsTab() },
      { id: "shortcuts", label: "Keyboard shortcuts", section: "Tron", run: () => openSettingsTab("shortcuts") },
      { id: "theme-system", label: "Use the system's light or dark look", section: "Tron", run: () => setTheme("system") },
      { id: "theme-dark", label: "Use the dark look", section: "Tron", run: () => setTheme("dark") },
      { id: "theme-light", label: "Use the light look", section: "Tron", run: () => setTheme("light") },
      { id: "theme-colour", label: "Use the colour look", section: "Tron", run: () => setTheme("modern") },
      { id: "tutorial", label: "Show me around", section: "Tron", run: onTutorial },
      { id: "setup", label: "Set up a model", section: "Tron", run: onSetup },
      isElectronApp() && {
        id: "updates",
        label: "Check for updates",
        section: "Tron",
        run: () => {
          window.dispatchEvent(new Event("tron:manual-update-check"));
          void ipc?.checkForUpdates?.()?.catch?.(() => {});
        },
      },
    ];
    return actions.filter((a): a is PaletteAction => !!a);
  }, [
    open, hosts, hotkeys, hidesBox, sessions, activeTabId, activeSessionId, maximizedSessionId,
    createTab, closeTabs, bringBack, duplicateTab, closePane, splitUserAction, toggleMaximizePane, openBrowserTab, openSettingsTab,
    setTheme, stopAgentForSession, onConnect, onOpenSaved, onOpenPast, onStart, onSave, onSetup, onTutorial, onToggleSidebar, onToggleBox, onOverview, onNext, focusPane,
  ]);
}
