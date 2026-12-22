import type { ReactNode } from "react";
import { Maximize2, Menu, Minimize2, X } from "lucide-react";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useSessionNames } from "../../contexts/MachineContext";
import { formatHotkey } from "../../hooks/useHotkey";

interface PaneHeadProps {
  sessionId: string;
  /** Leave out to show the session's own name. */
  title?: string;
  /** Where the session is: a path, a branch, an address. */
  detail?: ReactNode;
  /** Stands in for the name and the detail. */
  bar?: ReactNode;
  children?: ReactNode;
  /** For panes that are not a terminal: a session is closed from the sidebar. */
  onClose?: () => void;
  /** Out of the window, to make room above a keyboard. */
  away?: boolean;
}

/** Opens the list of sessions. Only shown while that list is not on screen. */
export function SessionsButton() {
  const { hotkeys } = useConfig();
  return (
    <button
      type="button"
      className="icon-button pane-menu"
      data-testid="pane-menu"
      aria-label="Sessions"
      title={`Sessions (${formatHotkey(hotkeys.toggleSidebar)})`}
      onClick={() => window.dispatchEvent(new Event("tron:toggleSidebar"))}
    >
      <Menu />
    </button>
  );
}

/** The top of every pane: what it is, where it is, and what you can do with it. */
export function PaneHead({ sessionId, title, detail, bar, children, onClose, away }: PaneHeadProps) {
  const { tabs, activeTabId, maximizedSessionId, toggleMaximizePane } = useLayout();
  const { hotkeys } = useConfig();
  const names = useSessionNames();
  const split = tabs.some((t) => t.id === activeTabId && t.root.type === "split");
  const maximised = maximizedSessionId === sessionId;

  return (
    <header className="pane-head drag-region" inert={away}>
      <SessionsButton />
      {bar ?? (
        <>
          <b className="pane-name" data-testid="pane-name">{title ?? names.get(sessionId)}</b>
          <span className="pane-detail">{detail}</span>
        </>
      )}
      <span className="pane-tools">
        {children}
        {split && (
          <button
            type="button"
            className="icon-button"
            data-testid="maximize-pane"
            aria-label={maximised ? "Show all panes" : "Fill the window"}
            title={`${maximised ? "Show all panes" : "Fill the window"} (${formatHotkey(hotkeys.maximizePane)})`}
            onClick={() => toggleMaximizePane(sessionId)}
          >
            {maximised ? <Minimize2 /> : <Maximize2 />}
          </button>
        )}
        {onClose && (
          <button type="button" className="icon-button" aria-label="Close" title="Close" onClick={onClose}>
            <X />
          </button>
        )}
      </span>
    </header>
  );
}
