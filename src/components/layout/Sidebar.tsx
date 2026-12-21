import { useState } from "react";
import { AnimatePresence, Reorder, motion } from "framer-motion";
import { Bookmark, Globe, LoaderCircle, MonitorUp, Plus, Search, Settings, SquareTerminal } from "lucide-react";
import type { Tab } from "../../types";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames, type MachineGroup } from "../../contexts/MachineContext";
import { formatHotkey } from "../../hooks/useHotkey";
import { useLongPress } from "../../hooks/useLongPress";
import { unsavedChanges } from "../../services/drafts";
import { isSshOnly } from "../../services/mode";
import { leaves, PAGES } from "../../utils/machines";
import { isElectronApp, isMacOS } from "../../utils/platform";
import { Menu, MenuItem, MenuRule, type MenuPoint } from "../ui/Menu";
import { SessionRow, type TabActions } from "./SessionRow";
import { Swatches } from "./Swatches";
import { TronMark } from "./TronMark";

interface SidebarProps {
  /** In the drawer rows are taller and show what each session printed last. */
  roomy?: boolean;
  onConnect: () => void;
  onOpenSaved: () => void;
  onSave: (tabId: string) => void;
  confirm: (message: string, description?: string) => Promise<boolean>;
  /** Something was chosen, so what is on top of the sessions can close. */
  onDone?: () => void;
}

interface MachineProps extends TabActions {
  group: MachineGroup;
  roomy: boolean;
  onDone?: () => void;
}

function Machine({ group, roomy, onDone, ...actions }: MachineProps) {
  const { tabs, reorderTabs, createTabOnMachineOf, openBrowserTab } = useLayout();
  const names = useSessionNames();
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const [opening, setOpening] = useState(false);
  const { press } = useLongPress(setMenu);

  const ids = group.tabs.map((t) => t.id);
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const order = dragOrder?.length === ids.length ? dragOrder : ids;

  const moveTo = (id: string, slot: number) => {
    const from = tabs.findIndex((t) => t.id === id);
    const to = tabs.findIndex((t) => t.id === ids[slot]);
    if (from >= 0 && to >= 0 && from !== to) reorderTabs(from, to);
  };

  const openAnother = async () => {
    if (group.key === PAGES) {
      openBrowserTab();
      onDone?.();
      return;
    }
    const pane = group.tabs.flatMap((t) => leaves(t.root)).find((p) => !p.contentType || p.contentType === "terminal");
    if (!pane || opening) return;
    setOpening(true);
    await createTabOnMachineOf(pane.sessionId).finally(() => setOpening(false));
    onDone?.();
  };

  return (
    <section className="machine" data-line={group.colour} aria-label={group.name}>
      <header
        onPointerDown={press}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        <i className="dot" aria-hidden />
        <h2>{group.name}</h2>
        <button
          type="button"
          className="machine-add"
          data-testid={group.kind === "local" ? "tab-create" : undefined}
          aria-label={`New session on ${group.name}`}
          title={`New session on ${group.name}`}
          onClick={() => void openAnother()}
        >
          {opening ? <LoaderCircle className="spin" /> : <Plus />}
        </button>
      </header>
      <Reorder.Group as="ul" axis="y" values={order} onReorder={setDragOrder}>
        <AnimatePresence initial={false}>
          {order.map((id) => {
            const tab = group.tabs.find((t) => t.id === id);
            if (!tab) return null;
            return (
              <SessionRow
                key={id}
                tab={tab}
                group={group}
                names={names}
                preview={roomy}
                onMove={(t, by) => moveTo(t.id, ids.indexOf(t.id) + by)}
                onDropped={() => {
                  if (dragOrder) moveTo(id, dragOrder.indexOf(id));
                  setDragOrder(null);
                }}
                {...actions}
              />
            );
          })}
        </AnimatePresence>
      </Reorder.Group>
      <Menu label={`${group.name} options`} point={menu} onOpenChange={(open) => !open && setMenu(null)}>
        <MenuItem icon={Plus} onSelect={() => void openAnother()}>New session here</MenuItem>
        <MenuRule />
        <Swatches machine={group} />
      </Menu>
    </section>
  );
}

export function Sidebar({ roomy = false, onConnect, onOpenSaved, onSave, confirm, onDone }: SidebarProps) {
  const { tabs, activeTabId, sessions, createTab, closeTab, revealSession, openSettingsTab, openBrowserTab } = useLayout();
  const { groups } = useMachines();
  const { hotkeys } = useConfig();
  const key = (action: string) => formatHotkey(hotkeys[action] ?? "");
  const inSettings = tabs.some((t) => t.id === activeTabId && t.activeSessionId === "settings");

  const isBusy = (tab: Tab) => leaves(tab.root).some((p) => sessions.get(p.sessionId)?.dirty);
  const actions: TabActions = {
    onSave,
    onSelect: (sessionId) => {
      revealSession(sessionId);
      onDone?.();
    },
    onClose: async (tab) => {
      const unsaved = unsavedChanges(leaves(tab.root).map((p) => p.sessionId));
      const question = unsaved ? "Close without saving?" : isBusy(tab) && "Close this terminal session?";
      if (!question || (await confirm(question, unsaved ?? undefined))) closeTab(tab.id);
    },
    onCloseOthers: async (tab) => {
      const others = tabs.filter((t) => t.id !== tab.id);
      const ask = `Close the other ${others.length === 1 ? "session" : `${others.length} sessions`}?`;
      const unsaved = unsavedChanges(others.flatMap((t) => leaves(t.root)).map((p) => p.sessionId));
      if (others.length && (await confirm(ask, unsaved ?? undefined))) others.forEach((t) => closeTab(t.id));
    },
  };
  const then = (run: () => unknown) => () => {
    onDone?.();
    run();
  };

  return (
    <nav className="sidebar" data-roomy={roomy || undefined} data-testid="tab-bar" data-tutorial="tab-bar" aria-label="Sessions">
      <div className="sidebar-head drag-region">
        {!(isElectronApp() && isMacOS()) && <span className="sidebar-mark"><TronMark /></span>}
        <button
          type="button"
          className="icon-button"
          aria-label="Search"
          title={`Search (${key("commandPalette")})`}
          onClick={then(() => window.dispatchEvent(new Event("tron:openCommandPalette")))}
        >
          <Search />
        </button>
        <Menu
          label="New"
          align="end"
          trigger={
            <button type="button" className="icon-button" data-testid="tab-create-dropdown" aria-label="New" title="New">
              <Plus />
            </button>
          }
        >
          {!isSshOnly() && (
            <MenuItem icon={SquareTerminal} hint={key("newTab")} testId="tab-create-terminal" onSelect={then(createTab)}>
              New session
            </MenuItem>
          )}
          <MenuItem icon={MonitorUp} testId="tab-create-ssh" onSelect={then(onConnect)}>Connect a machine</MenuItem>
          <MenuItem icon={Globe} testId="tab-create-browser" onSelect={then(() => openBrowserTab())}>
            Open a web page
          </MenuItem>
          <MenuRule />
          <MenuItem icon={Bookmark} testId="tab-load-saved" onSelect={then(onOpenSaved)}>Saved sessions</MenuItem>
        </Menu>
      </div>
      <motion.div className="sidebar-list" layoutScroll>
        {groups.map((group) => (
          <Machine key={group.key} group={group} roomy={roomy} onDone={onDone} {...actions} />
        ))}
      </motion.div>
      <div className="sidebar-foot">
        <button type="button" className="connect-machine" data-testid="connect-machine" onClick={then(onConnect)}>
          Connect a machine
        </button>
        <button
          type="button"
          className="icon-button"
          data-testid="tab-settings"
          aria-label="Settings"
          aria-pressed={inSettings}
          title={`Settings (${key("openSettings")})`}
          onClick={then(() => openSettingsTab())}
        >
          <Settings />
        </button>
      </div>
    </nav>
  );
}
