import { useEffect, useRef, useState } from "react";
import { Reorder } from "framer-motion";
import { ArrowDown, ArrowUp, Bookmark, CirclePause, Copy, Pencil, X } from "lucide-react";
import type { Tab } from "../../types";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, type MachineGroup } from "../../contexts/MachineContext";
import { useDragGate } from "../../hooks/useDragGate";
import { useLongPress } from "../../hooks/useLongPress";
import { whenIs } from "../../features/limits/words";
import { goOnThen } from "../../services/limits";
import { useWaiting } from "../../services/waiting";
import { leaves } from "../../utils/machines";
import { spring } from "../../utils/motion";
import { isTouchDevice } from "../../utils/platform";
import { Menu, MenuItem, MenuRule, type MenuPoint } from "../ui/Menu";
import { SessionLine } from "./SessionLine";
import { SessionNote, SessionSign } from "./SessionState";
import { Swatches } from "./Swatches";

export interface TabActions {
  onClose: (tab: Tab) => void;
  onCloseOthers: (tab: Tab) => void;
  onSave: (tabId: string) => void;
  onSelect: (sessionId: string) => void;
}

interface SessionRowProps extends TabActions {
  tab: Tab;
  group: MachineGroup;
  names: Map<string, string>;
  /** There is room for a second line. */
  preview: boolean;
  onMove: (tab: Tab, by: -1 | 1) => void;
  onDropped: () => void;
}

export function SessionRow({ tab, group, names, preview, onMove, onDropped, onClose, onCloseOthers, onSave, onSelect }: SessionRowProps) {
  const { activeTabId, activeSessionId, sessions, renameTab, lockTabTitle, freeTabTitle, duplicateTab } = useLayout();
  const { machineOf } = useMachines();
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const { controls, dragged, arm } = useDragGate(draft !== null);
  const { held, press } = useLongPress(setMenu);
  const row = useRef<HTMLDivElement>(null);

  const active = tab.id === activeTabId;
  const panes = leaves(tab.root);
  const waits = useWaiting()[panes[0].sessionId];
  const at = group.tabs.indexOf(tab);
  /** An agent has opened it, and it stands below the session of that one. */
  const isBelow = !!tab.openedBy && group.tabs.slice(0, at).some((other) => leaves(other.root).some((pane) => pane.sessionId === tab.openedBy));

  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const rename = () => setDraft(names.get(panes[0].sessionId) ?? tab.title);
    window.addEventListener("tron:renameActiveTab", rename);
    return () => window.removeEventListener("tron:renameActiveTab", rename);
  });

  const commitName = () => {
    const id = tab.activeSessionId;
    const name = draft?.trim();
    setDraft(null);
    if (name === undefined || !id || name === names.get(panes[0].sessionId)) return;
    if (!name) return freeTabTitle(id);
    renameTab(id, name, { force: true });
    lockTabTitle(id);
  };

  return (
    <Reorder.Item
      as="li"
      value={tab.id}
      drag={isTouchDevice() ? false : "y"}
      dragListener={false}
      dragControls={controls}
      dragElastic={0.08}
      dragMomentum={false}
      onDragEnd={onDropped}
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={spring}
      whileDrag={{ zIndex: 2 }}
      className="session"
    >
      {panes.map((pane, i) => {
        const id = pane.sessionId;
        const here = active && activeSessionId === id;
        const page = pane.contentType === "browser" || pane.contentType === "editor";
        const { disconnected, noShell } = sessions.get(id) ?? {};
        const lost = !!(disconnected || noShell);
        return (
          <div
            key={id}
            ref={i === 0 ? row : undefined}
            className="session-row"
            data-line={page ? group.colour : machineOf(id).colour}
            data-here={here || undefined}
            data-pane={i > 0 || isBelow || undefined}
            data-lost={lost || undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY });
            }}
            // The middle button closes it, and must not begin to scroll on Windows.
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && i === 0 && onClose(tab)}
          >
            <SessionSign sessionId={id} />
            {i === 0 && draft !== null ? (
              <input
                autoFocus
                className="session-rename"
                aria-label="Session name"
                value={draft}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") commitName();
                  if (e.key === "Escape") setDraft(null);
                }}
              />
            ) : (
              <button
                type="button"
                className="session-open"
                data-testid={i === 0 ? `tab-${tab.id}` : undefined}
                aria-current={here ? "page" : undefined}
                title={names.get(id)}
                onPointerDown={(e) => {
                  press(e);
                  if (i === 0) arm(e);
                }}
                onClick={(e) => {
                  if (e.detail > 0 && (dragged.current || held.current)) return;
                  onSelect(id);
                }}
                onDoubleClick={() => i === 0 && setDraft(names.get(id) ?? tab.title)}
              >
                <span className="session-head">
                  <span className="session-name">{names.get(id)}</span>
                  <span className="session-note"><SessionNote sessionId={id} /></span>
                </span>
                {preview && !page && <SessionLine sessionId={id} />}
              </button>
            )}
            {i === 0 && (
              <button
                type="button"
                className="session-close"
                data-testid={`tab-close-${tab.id}`}
                aria-label={`Close ${names.get(id)}`}
                onClick={() => onClose(tab)}
              >
                <X />
              </button>
            )}
          </div>
        );
      })}
      <Menu label={`${names.get(panes[0].sessionId)} options`} point={menu} onOpenChange={(open) => !open && setMenu(null)}>
        <MenuItem icon={Pencil} onSelect={() => setDraft(names.get(panes[0].sessionId) ?? tab.title)}>Rename</MenuItem>
        <MenuItem icon={Copy} onSelect={() => void duplicateTab(tab.id)}>Duplicate</MenuItem>
        <MenuItem icon={Bookmark} testId="tab-save-remote" onSelect={() => onSave(tab.id)}>Save for later</MenuItem>
        {group.tabs.length > 1 && (
          <>
            <MenuItem icon={ArrowUp} disabled={at === 0} onSelect={() => onMove(tab, -1)}>Move up</MenuItem>
            <MenuItem icon={ArrowDown} disabled={at === group.tabs.length - 1} onSelect={() => onMove(tab, 1)}>Move down</MenuItem>
          </>
        )}
        {waits && <MenuItem icon={CirclePause} onSelect={() => void goOnThen([panes[0].sessionId], false)}>{`Don’t go on ${whenIs(waits)}`}</MenuItem>}
        <MenuRule />
        <Swatches machine={group} />
        <MenuRule />
        <MenuItem icon={X} onSelect={() => onClose(tab)}>Close</MenuItem>
        <MenuItem danger onSelect={() => onCloseOthers(tab)}>Close the others</MenuItem>
      </Menu>
    </Reorder.Item>
  );
}
