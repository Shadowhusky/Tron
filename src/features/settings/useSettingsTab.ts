import { useLayout } from "../../contexts/LayoutContext";
import { softly } from "../../utils/softly";
import { showSection } from "./currentSection";

/** The settings tab: whether it is on screen, and the way in and back out of it. */
export function useSettingsTab() {
  const { tabs, activeTabId, openSettingsTab, closeTabs } = useLayout();
  const tab = tabs.find((t) => t.root.type === "leaf" && t.root.contentType === "settings");
  const active = !!tab && tab.id === activeTabId;
  const leave = () => tab && softly(() => closeTabs([tab.id]));
  return {
    active,
    leave,
    toggle: () => (active ? leave() : softly(() => openSettingsTab())),
    /** On small screens this is the list of all sections. */
    open: () => {
      showSection(null);
      softly(() => openSettingsTab());
    },
  };
}
