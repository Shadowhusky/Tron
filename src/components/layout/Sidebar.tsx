import { useState, type ReactNode } from "react";
import { AnimatePresence, Reorder, motion } from "framer-motion";
import { Bookmark, Globe, History, LayoutGrid, LoaderCircle, MessageSquarePlus, MonitorUp, Plus, Search, Settings, SquareTerminal } from "lucide-react";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames, type MachineGroup } from "../../contexts/MachineContext";
import { useSettingsTab } from "../../features/settings/useSettingsTab";
import { formatHotkey } from "../../hooks/useHotkey";
import { useInTheApp } from "../../hooks/useInTheApp";
import { useLongPress } from "../../hooks/useLongPress";
import { isSshOnly } from "../../services/mode";
import { leaves, LOCAL_MACHINE, PAGES } from "../../utils/machines";
import { isElectronApp, isMacOS } from "../../utils/platform";
import { Menu, MenuItem, MenuRule, type MenuPoint } from "../ui/Menu";
import { InTheApp, InTheAppAlone } from "./InTheApp";
import { SessionRow, type TabActions } from "./SessionRow";
import { Swatches } from "./Swatches";
import { TronMark } from "./TronMark";

interface SidebarProps {
  /** In the drawer rows are taller and show what each session printed last. */
  roomy?: boolean;
  onOverview: () => void;
  onConnect: () => void;
  onOpenSaved: () => void;
  onOpenPast: () => void;
  onStart: () => void;
  onSave: (tabId: string) => void;
  /** Something was chosen, so what is on top of the sessions can close. */
  onDone?: () => void;
  /** Takes the place of the sessions, above the same foot. */
  cover?: ReactNode;
  /** Stand between the sessions and the foot. */
  notices?: ReactNode;
}

interface MachineProps extends TabActions {
  group: MachineGroup;
  /** What the app has open there and this page does not. */
  inTheApp?: ReactNode;
  roomy: boolean;
  onDone?: () => void;
}

function Machine({ group, roomy, inTheApp, onDone, ...actions }: MachineProps) {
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
    // Connecting takes a while, and an impatient press is not meant for a second connection.
    if (!pane || (opening && group.kind !== "local")) return;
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
      {inTheApp}
      <Menu label={`${group.name} options`} point={menu} onOpenChange={(open) => !open && setMenu(null)}>
        <MenuItem icon={Plus} onSelect={() => void openAnother()}>New session here</MenuItem>
        <MenuRule />
        <Swatches machine={group} />
      </Menu>
    </section>
  );
}

export function Sidebar({ roomy = false, onOverview, onConnect, onOpenSaved, onOpenPast, onStart, onSave, onDone, cover, notices }: SidebarProps) {
  const { tabs, createTab, closeTabs, revealSession, openBrowserTab } = useLayout();
  const settings = useSettingsTab();
  const { groups } = useMachines();
  const inTheApp = useInTheApp();
  const alone = [...inTheApp].filter(([key]) => !groups.some((group) => group.key === key));
  const showAlone = ([key, machine]: (typeof alone)[number]) => <InTheAppAlone key={key} {...machine} preview={roomy} onDone={onDone} />;
  const { hotkeys } = useConfig();
  const key = (action: string) => formatHotkey(hotkeys[action] ?? "");

  const actions: TabActions = {
    onSave,
    onSelect: (sessionId) => {
      revealSession(sessionId);
      onDone?.();
    },
    onClose: (tab) => void closeTabs([tab.id]),
    onCloseOthers: (tab) => void closeTabs(tabs.flatMap((t) => (t.id === tab.id ? [] : [t.id]))),
  };
  const then = (run: () => unknown) => () => {
    onDone?.();
    run();
  };

  return (
    <nav
      className="sidebar"
      data-roomy={roomy || undefined}
      data-cover={!!cover || undefined}
      data-testid="tab-bar"
      data-tutorial="tab-bar"
      aria-label={cover ? "Settings" : "Sessions"}
    >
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
        <button
          type="button"
          className="icon-button"
          data-testid="open-overview"
          aria-label="See every session"
          title={`See every session (${key("overview")})`}
          onClick={then(onOverview)}
        >
          <LayoutGrid />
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
          {!isSshOnly() && <MenuItem icon={MessageSquarePlus} testId="start-agent" onSelect={then(onStart)}>Start an agent</MenuItem>}
          <MenuItem icon={MonitorUp} testId="tab-create-ssh" onSelect={then(onConnect)}>Connect a machine</MenuItem>
          <MenuItem icon={Globe} testId="tab-create-browser" onSelect={then(() => openBrowserTab())}>
            Open a web page
          </MenuItem>
          <MenuRule />
          <MenuItem icon={Bookmark} testId="tab-load-saved" onSelect={then(onOpenSaved)}>Saved sessions</MenuItem>
          {!isSshOnly() && <MenuItem icon={History} testId="open-past" onSelect={then(onOpenPast)}>Past conversations</MenuItem>}
        </Menu>
      </div>
      <motion.div className="sidebar-list" layoutScroll>
        {alone.filter(([key]) => key === LOCAL_MACHINE).map(showAlone)}
        {groups.map((group) => {
          const more = inTheApp.get(group.key);
          return <Machine key={group.key} group={group} inTheApp={more && <InTheApp {...more} preview={roomy} onDone={onDone} />} roomy={roomy} onDone={onDone} {...actions} />;
        })}
        {alone.filter(([key]) => key !== LOCAL_MACHINE).map(showAlone)}
      </motion.div>
      {cover}
      {notices}
      <div className="sidebar-foot">
        <button type="button" className="connect-machine" data-testid="connect-machine" onClick={then(onConnect)}>
          Connect a machine
        </button>
        <button
          type="button"
          className="icon-button"
          data-testid="tab-settings"
          aria-label="Settings"
          aria-pressed={settings.active}
          title={`Settings (${key("openSettings")})`}
          onClick={then(roomy ? settings.open : settings.toggle)}
        >
          <Settings />
        </button>
      </div>
    </nav>
  );
}
