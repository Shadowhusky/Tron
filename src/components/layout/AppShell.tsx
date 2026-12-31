import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { useAgentContext } from "../../contexts/AgentContext";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useTheme } from "../../contexts/ThemeContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { SettingsNav } from "../../features/settings/components/SettingsNav";
import { Onboarding } from "../../features/onboarding/components/Onboarding";
import { useSettingsTab } from "../../features/settings/useSettingsTab";
import { UpdateDialog } from "../../features/updates/UpdateDialog";
import { useRenewal } from "../../features/updates/useRenewal";
import { useAttention } from "../../hooks/useAttention";
import { useAppHeight } from "../../hooks/useAppHeight";
import { useConfirm } from "../../hooks/useConfirm";
import { useCalled } from "../../features/calls/useCalled";
import { useFirstLook } from "../../hooks/useFirstLook";
import { matchesHotkey, useHotkey } from "../../hooks/useHotkey";
import { useNextCalling } from "../../hooks/useNextCalling";
import { useSize } from "../../hooks/useSize";
import { useStartElsewhere } from "../../hooks/useStartElsewhere";
import { usePaletteActions } from "../../hooks/usePaletteActions";
import { usePaneFocus } from "../../hooks/usePaneFocus";
import { useSidebarDocks } from "../../hooks/useSidebarDocks";
import { useWindowColour } from "../../hooks/useWindowColour";
import { useTronCommand } from "../../features/command/useTronCommand";
import { useTriesGoOn } from "../../features/two/useTriesGoOn";
import { useShareSessions } from "../../hooks/useShareSessions";
import { setAsker } from "../../services/ask";
import { showsNow } from "../../services/news";
import { setSummon } from "../../services/summon";
import { setDesktopNotificationsEnabled } from "../../services/desktopNotify";
import type { Wanted } from "../../features/connect/ConnectPage";
import type { SyncTab } from "../../types";
import { leaves } from "../../utils/machines";
import { loadWhenIdle, onDemand } from "../ui/onDemand";
import { isElectronApp, isMacOS, isTouchDevice } from "../../utils/platform";
import { sayError } from "../../utils/sayError";
import CommandPalette, { type Looking } from "../ui/CommandPalette";
import { Drawer } from "../ui/Drawer";
import { Once } from "../ui/Once";
import { TabWheel, type WheelItem } from "../ui/TabWheel";
import { Toast } from "../ui/Toast";
import { FileMenu } from "./FileMenu";
import { LinkMenu } from "./LinkMenu";
import { KeepsFixing } from "../../features/checks/KeepsFixing";
import { HomeOffer, Notices } from "./Notices";
import { Overview } from "./Overview";
import { Sidebar } from "./Sidebar";
import { WindowClose } from "./WindowClose";
import { Workspace } from "./Workspace";

const ConnectPage = onDemand(() => import("../../features/connect/ConnectPage").then((m) => ({ default: m.ConnectPage })));
const SavedTabsModal = onDemand(() => import("./SavedTabsModal"));
const HomeScreen = onDemand(() => import("../../features/calls/HomeScreen").then((m) => ({ default: m.HomeScreen })));

/** Longer than the sidebar's transition, so terminals resize once, after it. */
const SIDEBAR_MS = 280;

const send = (name: string, detail?: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }));

interface Palette {
  open: boolean;
  query: string;
  looking: Looking;
  /** How often it was opened. Each time it starts afresh, but it stays the same while it closes. */
  times: number;
}

/** The session wheel: opens while its keys are held. The keys never reach the terminal. */
function useWheel(count: number) {
  const { hotkeys } = useConfig();
  const [open, setOpen] = useState(false);
  const combo = hotkeys.tabWheel;
  useEffect(() => {
    if (!combo || count < 2) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!matchesHotkey(e, combo)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [combo, count]);
  return { open, combo, close: () => setOpen(false) };
}

export function AppShell() {
  const {
    tabs,
    sessions, activeTabId, activeSessionId, isHydrated,
    selectTab, revealSession, toggleMaximizePane,
    createSSHTab, resumeSSH, createRemoteTab, resumeRemote, saveTab, loadSavedTab, setConfirmHandler,
  } = useLayout();
  const { resolvedTheme } = useTheme();
  const { config, hotkeys, updateConfig, isLoaded } = useConfig();
  const { groups, machineOf } = useMachines();
  const names = useSessionNames();
  const { setActiveSessionForNotifications } = useAgentContext();
  useAppHeight();
  useAttention();
  useShareSessions();

  const { confirm, dialog: confirmDialog } = useConfirm();
  useEffect(() => {
    setConfirmHandler(confirm);
    setAsker(confirm);
  }, [setConfirmHandler, confirm]);

  const [settingUp, setSettingUp] = useState(false);
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState(false);
  const [connect, setConnect] = useState<Wanted | null>(null);
  const [palette, setPalette] = useState<Palette>({ open: false, query: "", looking: "all", times: 0 });
  const openPalette = useCallback((query: string, looking: Looking = "all") => setPalette(({ times }) => ({ open: true, query, looking, times: times + 1 })), []);
  const closePalette = useCallback(() => setPalette((now) => ({ ...now, open: false })), []);

  const connecting = !!connect && !settingUp;
  const closeConnect = useCallback(() => setConnect(null), []);
  const [connectedFrom, setConnectedFrom] = useState(activeSessionId);
  if (connectedFrom !== activeSessionId) {
    setConnectedFrom(activeSessionId);
    // The first session may come a moment after the window, and somebody may be typing an address by then.
    if (connectedFrom) setConnect(null);
  }
  const lastFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (connecting || isTouchDevice() || document.activeElement !== document.body) return;
    lastFocus.current?.focus({ preventScroll: true });
  }, [connecting]);

  const docked = useSidebarDocks();
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = useCallback(() => setDrawer(false), []);
  useFirstLook(isHydrated && isLoaded && !docked, useCallback(() => setDrawer(true), []));
  useCalled(isHydrated, closeDrawer);
  const drawerOpen = drawer && !docked;
  const hideSidebar = !!config.hideSidebar;
  const toggleSidebar = useCallback(() => {
    if (!docked) return setDrawer((open) => !open);
    send("tron:splitDragStart");
    setTimeout(() => send("tron:splitDragEnd"), SIDEBAR_MS);
    updateConfig({ hideSidebar: !hideSidebar });
  }, [docked, hideSidebar, updateConfig]);

  useEffect(() => {
    const on = <T,>(name: string, run: (detail: T) => void) => {
      const listener = (e: Event) => run((e as CustomEvent).detail ?? {});
      window.addEventListener(name, listener);
      return () => window.removeEventListener(name, listener);
    };
    const stops = [
      on<{ profileId?: string } & Wanted>("tron:open-ssh-modal", ({ profileId, ...how }) => setConnect({ ssh: profileId, ...how })),
      on<{ id?: string; url?: string } & Wanted>("tron:open-remote-modal", ({ id, url, ...how }) => setConnect({ remote: id ?? url, ...how })),
      on<{ sessionId: string }>("tron:focusSession", ({ sessionId }) => revealSession(sessionId)),
      on<{ query?: string }>("tron:openCommandPalette", ({ query = "" }) => openPalette(query)),
      on("tron:toggleSidebar", toggleSidebar),
      on("tron:homeScreen", () => setAdding(true)),
    ];
    return () => stops.forEach((stop) => stop());
  }, [openPalette, revealSession, toggleSidebar]);

  useEffect(() => void (isLoaded && setSummon(hotkeys.summon)), [isLoaded, hotkeys.summon]);
  useEffect(() => setDesktopNotificationsEnabled(config.desktopNotifications !== false), [config.desktopNotifications]);

  useSize();
  useTronCommand();
  useTriesGoOn();
  const settings = useSettingsTab();
  useHotkey("openSettings", settings.toggle, [settings.toggle]);
  useHotkey("toggleSidebar", toggleSidebar, [toggleSidebar]);
  const toggleBox = useCallback(() => updateConfig({ hidePanelInput: !config.hidePanelInput }), [config.hidePanelInput, updateConfig]);
  useHotkey("maximizePane", () => toggleMaximizePane(), [toggleMaximizePane]);
  const [overview, setOverview] = useState(false);
  const openOverview = useCallback(() => setOverview(true), []);
  const closeOverview = useCallback(() => setOverview(false), []);
  useHotkey("overview", () => setOverview((on) => !on));
  const onNext = useNextCalling();
  useHotkey("nextCalling", onNext);
  useHotkey("commandPalette", () => (palette.open && palette.looking === "all" ? closePalette() : openPalette("")));
  useHotkey("tabSearch", () => (palette.open && palette.looking === "sessions" ? closePalette() : openPalette("", "sessions")));
  useHotkey("splitWith", () => openPalette("split with"));
  const focusPane = usePaneFocus();

  const onConnect = useCallback(() => setConnect({}), []);
  const onOpenSaved = useCallback(() => setSaved(true), []);
  const onOpenPast = useCallback(() => openPalette("", "conversations"), [openPalette]);
  const onStart = useCallback(() => openPalette("", "projects"), [openPalette]);
  const elsewhere = useStartElsewhere();
  const onSetup = useCallback(() => setSettingUp(true), []);
  const onTutorial = useCallback(() => send("tron:tutorial"), []);
  const onSave = useCallback(
    (tabId: string) => {
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab) return;
      saveTab(tabId, names.get(leaves(tab.root)[0].sessionId) ?? tab.title)
        .then(() => send("tron:toast", { message: "Saved. Find it under Saved sessions." }))
        .catch((e: unknown) => send("tron:toast", { message: sayError(e) }));
    },
    [tabs, names, saveTab],
  );
  const actions = usePaletteActions({
    open: palette.open, onConnect, onOpenSaved, onOpenPast, onStart, onSave, onSetup, onTutorial, onToggleSidebar: toggleSidebar, onToggleBox: toggleBox, onOverview: openOverview, onNext, focusPane,
  });
  const onAsk = useCallback((prompt: string) => send("tron:ask", { prompt }), []);

  const loading = useRef(false);
  const loadSaved = async (tab: SyncTab) => {
    if (loading.current) return;
    loading.current = true;
    try {
      await loadSavedTab(tab);
      setSaved(false);
    } finally {
      loading.current = false;
    }
  };

  const wheelItems = useMemo<WheelItem[]>(
    () =>
      groups.flatMap((g) =>
        g.tabs.map((tab) => {
          const [first] = leaves(tab.root);
          return { tabId: tab.id, name: names.get(first.sessionId) ?? tab.title, machine: g.name, colour: g.colour };
        }),
      ),
    [groups, names],
  );
  const wheel = useWheel(wheelItems.length);

  const inFront = tabs.find((t) => t.id === activeTabId);
  const open = inFront ? leaves(inFront.root).map((p) => p.sessionId) : [];
  // Two agents that try something say how it goes in the box of the session that asked them.
  const tries = [...sessions.values()].flatMap(({ id, attempt }) => (attempt && open.includes(attempt.of) ? [id] : []));
  const seen = [...open, ...tries].join(" ");
  const onScreen = useMemo(() => new Set(seen.split(" ").filter(Boolean)), [seen]);
  useEffect(() => {
    setActiveSessionForNotifications(onScreen);
    showsNow(onScreen);
  }, [onScreen, setActiveSessionForNotifications]);

  const ready = isHydrated && isLoaded;
  useEffect(() => {
    const loader = document.getElementById("tron-loader");
    if (!ready || !loader) return;
    loader.classList.add("fade-out");
    setTimeout(() => loader.remove(), 300);
    loadWhenIdle();
  }, [ready]);
  useRenewal();
  const desk = useRef<HTMLDivElement>(null);
  const colour = activeSessionId ? machineOf(activeSessionId).colour : "green";
  useWindowColour(desk, ready ? resolvedTheme : "", colour);
  if (!ready) return null;

  const sidebar = { onOverview: openOverview, onConnect, onOpenSaved, onOpenPast, onStart, onSave };
  const beside = docked && !hideSidebar;
  return (
    <div
      ref={desk}
      className="app"
      data-line={colour}
      data-sidebar={docked ? (hideSidebar ? "hidden" : "docked") : "drawer"}
      data-strip={(isElectronApp() && !isMacOS()) || undefined}
      data-lights={(isElectronApp() && isMacOS()) || undefined}
    >
      {docked ? (
        <div className="sidebar-dock" data-hidden={hideSidebar || undefined} inert={hideSidebar || overview}>
          <Sidebar onDone={connecting ? closeConnect : undefined} {...sidebar} cover={settings.active && <SettingsNav />} notices={beside && <Notices hidden={onScreen} place="sidebar" />} />
        </div>
      ) : (
        <Drawer open={drawerOpen} onClose={closeDrawer} label="Sessions">
          <Sidebar roomy onDone={closeDrawer} {...sidebar} notices={<HomeOffer onDone={closeDrawer} />} />
        </Drawer>
      )}
      <main className="workspace" inert={drawerOpen || overview}>
        <div className="workspace-sheets" data-page={settings.active || undefined} inert={connecting} onBlur={(e) => (lastFocus.current = e.target)}>
          <Workspace />
        </div>
        {connecting && (
          <div className="connect-cover">
            <Suspense fallback={null}>
              <ConnectPage
                key={connect.ssh ?? connect.remote}
                machine={connect}
                onSsh={async (profile, signal) => {
                  const again = connect.resume && profile.id === connect.ssh;
                  await (again ? resumeSSH : createSSHTab)(profile, signal);
                  closeConnect();
                  send("tron:ssh-profiles-changed");
                }}
                onRemote={async (url, signal) => {
                  await (connect.resume ? resumeRemote : createRemoteTab)(url, signal);
                  closeConnect();
                }}
                onClose={closeConnect}
              />
            </Suspense>
          </div>
        )}
        {!beside && <Notices hidden={onScreen} place="corner" overPage={connecting || settings.active} />}
      </main>

      <AnimatePresence>
        {overview && (
          <Suspense key="overview" fallback={null}>
            <Overview onClose={closeOverview} onSearch={(query) => openPalette(query, "sessions")} />
          </Suspense>
        )}
      </AnimatePresence>
      <Once when={palette.open}>
        <CommandPalette
          key={palette.times}
          open={palette.open}
          initialQuery={palette.query}
          looking={palette.looking}
          actions={actions}
          onAsk={onAsk}
          onElsewhere={elsewhere.choose}
          onClose={closePalette}
        />
      </Once>
      {elsewhere.dialog}
      {wheel.open && (
        <TabWheel
          items={wheelItems}
          currentTabId={activeTabId}
          combo={wheel.combo}
          onCommit={(tabId) => {
            wheel.close();
            if (tabId && tabId !== activeTabId) selectTab(tabId);
          }}
        />
      )}
      <LinkMenu />
      <FileMenu />

      <Once when={saved}>
        <SavedTabsModal show={saved} onLoad={loadSaved} onClose={() => setSaved(false)} />
      </Once>
      <Once when={adding}>
        <HomeScreen show={adding} onClose={() => setAdding(false)} />
      </Once>
      <Onboarding open={settingUp} onOpenChange={setSettingUp} />
      <UpdateDialog />
      <WindowClose />
      {confirmDialog}
      <KeepsFixing />
      <Toast />
    </div>
  );
}
