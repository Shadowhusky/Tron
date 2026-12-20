import type { ReactNode } from "react";
import { ChevronDown, Maximize2, Minimize2 } from "lucide-react";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { formatHotkey } from "../../hooks/useHotkey";

interface PaneHeadProps {
  sessionId: string;
  /** Leave out to show the session's own name. */
  title?: string;
  /** Where the session is: a path, a branch, an address. */
  detail?: ReactNode;
  children?: ReactNode;
}

/** The top of every pane: where its line starts, what it is, and what you can do with it. */
export function PaneHead({ sessionId, title, detail, children }: PaneHeadProps) {
  const { tabs, activeTabId, maximizedSessionId, toggleMaximizePane } = useLayout();
  const { machineOf } = useMachines();
  const { hotkeys } = useConfig();
  const names = useSessionNames();
  const split = tabs.some((t) => t.id === activeTabId && t.root.type === "split");
  const maximised = maximizedSessionId === sessionId;

  return (
    <header className="pane-head drag-region" data-line={machineOf(sessionId).colour}>
      <button
        type="button"
        className="pane-name"
        data-testid="pane-name"
        title={`Sidebar (${formatHotkey(hotkeys.toggleSidebar)})`}
        onClick={() => window.dispatchEvent(new Event("tron:toggleSidebar"))}
      >
        <i className="terminus" aria-hidden />
        <b>{title ?? names.get(sessionId)}</b>
        <ChevronDown aria-hidden />
      </button>
      <span className="pane-detail">{detail}</span>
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
      </span>
    </header>
  );
}
