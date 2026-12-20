import { useEffect, useRef, useState } from "react";
import { Reorder } from "framer-motion";
import { ArrowDown, ArrowUp, Bookmark, Copy, Pencil, X } from "lucide-react";
import type { Tab } from "../../types";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useStatuses, type MachineGroup } from "../../contexts/MachineContext";
import { useDragGate } from "../../hooks/useDragGate";
import { useLongPress } from "../../hooks/useLongPress";
import { readScreenBuffer } from "../../services/terminalBuffer";
import { formatElapsed } from "../../utils/agentStatusDisplay";
import { leaves } from "../../utils/machines";
import { spring } from "../../utils/motion";
import { isTouchDevice } from "../../utils/platform";
import { Menu, MenuItem, MenuRule, type MenuPoint } from "../ui/Menu";
import { Swatches } from "./Swatches";

export interface TabActions {
  onClose: (tab: Tab) => void;
  onCloseOthers: (tab: Tab) => void;
  onSave: (tabId: string) => void;
  onSelect: (sessionId: string) => void;
}

/** The last line a session printed, for telling sessions apart without opening them. */
function lastLine(sessionId: string): string {
  const lines = readScreenBuffer(sessionId, 12)?.split("\n") ?? [];
  return lines.map((l) => l.trim()).filter(Boolean).at(-1) ?? "";
}

function Stop({ sessionId, active, page }: { sessionId: string; active: boolean; page: boolean }) {
  const status = useStatuses().get(sessionId);
  const state = status?.permission ? "waiting" : status?.active ? "working" : active ? "here" : undefined;
  return <i className="stop" data-state={state} data-page={page || undefined} aria-hidden />;
}

function Note({ sessionId }: { sessionId: string }) {
  const { sessions } = useLayout();
  const status = useStatuses().get(sessionId);
  const lost = sessions.get(sessionId)?.disconnected;
  if (status?.permission) return <span className="needs-you">Needs you</span>;
  if (lost) return <span>{lost.connecting ? "Connecting" : "Offline"}</span>;
  if (status?.active && status.elapsedSeconds) return <span>{formatElapsed(status.elapsedSeconds)}</span>;
  return null;
}

interface SessionRowProps extends TabActions {
  tab: Tab;
  group: MachineGroup;
  names: Map<string, string>;
  /** Show what each session printed last, where there is room for a second line. */
  preview: boolean;
  onMove: (tab: Tab, by: -1 | 1) => void;
  onDropped: () => void;
}

export function SessionRow({ tab, group, names, preview, onMove, onDropped, onClose, onCloseOthers, onSave, onSelect }: SessionRowProps) {
  const { activeTabId, activeSessionId, sessions, renameTab, lockTabTitle, duplicateTab } = useLayout();
  const { machineOf } = useMachines();
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const { controls, dragged, arm } = useDragGate(draft !== null);
  const { held, press } = useLongPress(setMenu);
  const row = useRef<HTMLDivElement>(null);

  const active = tab.id === activeTabId;
  const panes = leaves(tab.root);
  const at = group.tabs.indexOf(tab);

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
    const name = draft?.trim();
    setDraft(null);
    if (!name || !tab.activeSessionId) return;
    renameTab(tab.activeSessionId, name, { force: true });
    lockTabTitle(tab.activeSessionId);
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
        const line = preview && !page ? lastLine(id) : "";
        const lost = !!sessions.get(id)?.disconnected;
        return (
          <div
            key={id}
            ref={i === 0 ? row : undefined}
            className="session-row"
            data-line={page ? group.colour : machineOf(id).colour}
            data-here={here || undefined}
            data-pane={i > 0 || undefined}
            data-lost={lost || undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY });
            }}
          >
            <b className="rail" aria-hidden />
            <Stop sessionId={id} active={here} page={page} />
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
                <span>{names.get(id)}</span>
                {line && <small>{line}</small>}
              </button>
            )}
            <span className="session-note"><Note sessionId={id} /></span>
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
        <MenuRule />
        <Swatches machine={group} />
        <MenuRule />
        <MenuItem icon={X} onSelect={() => onClose(tab)}>Close</MenuItem>
        <MenuItem danger onSelect={() => onCloseOthers(tab)}>Close the others</MenuItem>
      </Menu>
    </Reorder.Item>
  );
}
