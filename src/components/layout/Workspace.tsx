import { useMemo } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import SplitPane from "./SplitPane";

/**
 * Every tab stays mounted so terminals keep their state. The order is fixed by id:
 * moving a terminal in the document redraws it, which shows as a flicker.
 */
export function Workspace() {
  const { tabs, activeTabId } = useLayout();
  const stable = useMemo(() => [...tabs].sort((a, b) => (a.id < b.id ? -1 : 1)), [tabs]);
  return stable.map((tab) => (
    <div key={tab.id} className="workspace-tab" data-active={tab.id === activeTabId || undefined}>
      <SplitPane node={tab.root} maximizedSessionId={tab.maximizedSessionId ?? null} />
    </div>
  ));
}
