import { useMemo } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { Panes } from "./Panes";

/**
 * Every tab stays mounted so terminals keep their state, also one that was just closed. The order is fixed by id:
 * moving a terminal in the document redraws it, which shows as a flicker.
 */
export function Workspace() {
  const { tabs, closed, activeTabId } = useLayout();
  const stable = useMemo(
    () => [...tabs, ...closed.flatMap((c) => c.tabs.map(({ tab }) => tab))].sort((a, b) => (a.id < b.id ? -1 : 1)),
    [tabs, closed],
  );
  return stable.map((tab) => (
    <div key={tab.id} className="workspace-tab" data-active={tab.id === activeTabId || undefined}>
      <Panes tab={tab} />
    </div>
  ));
}
