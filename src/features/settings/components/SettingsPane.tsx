import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ComponentType } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronLeft } from "lucide-react";
import { PaneHead } from "../../../components/layout/PaneHead";
import { useConfig } from "../../../contexts/ConfigContext";
import { useLayout } from "../../../contexts/LayoutContext";
import { useFloating } from "../../../hooks/useFloating";
import { useMediaQuery } from "../../../hooks/useMediaQuery";
import { useSidebarDocks } from "../../../hooks/useSidebarDocks";
import { spring } from "../../../utils/motion";
import { showSection, useCurrentSection } from "../currentSection";
import { resolveSection, sections, type SectionId } from "../sections";
import { useSettingsTab } from "../useSettingsTab";
import { Agent } from "./Agent";
import { Appearance } from "./Appearance";
import { Machines } from "./Machines";
import { Models } from "./Models";
import { RemoteAccess } from "./RemoteAccess";
import { SectionList } from "./SectionList";
import { SettingsNav } from "./SettingsNav";
import { Shortcuts } from "./Shortcuts";
import { Storage } from "./Storage";
import { Tools } from "./Tools";
import { Updates } from "./Updates";

const PAGES: Record<SectionId, ComponentType> = {
  models: Models,
  agent: Agent,
  tools: Tools,
  appearance: Appearance,
  machines: Machines,
  "remote-access": RemoteAccess,
  shortcuts: Shortcuts,
  updates: Updates,
  storage: Storage,
};

function Page({ id, level }: { id: SectionId; level?: boolean }) {
  const { label, intro } = sections().find((s) => s.id === id)!;
  const Content = PAGES[id];
  return (
    <div className="settings-scroll">
      <div className="settings-body">
        <header className="settings-title">
          {!level && <h1>{label}</h1>}
          <p>{intro}</p>
        </header>
        <Content />
      </div>
    </div>
  );
}

/** A section on a small screen. Slides in over the list and takes the focus with it. */
function Level({ id }: { id: SectionId }) {
  const still = useReducedMotion();
  const level = useRef<HTMLDivElement>(null);
  useEffect(() => level.current?.focus({ preventScroll: true }), []);
  const away = still ? { opacity: 0 } : { x: "100%" };
  return (
    <motion.div
      ref={level}
      tabIndex={-1}
      className="settings-level"
      initial={away}
      animate={{ x: 0, opacity: 1 }}
      exit={away}
      transition={spring}
    >
      <header className="pane-head drag-region">
        <button
          type="button"
          className="icon-button settings-up"
          data-testid="settings-back"
          aria-label="All settings"
          title="All settings"
          onClick={() => showSection(null)}
        >
          <ChevronLeft />
        </button>
        <h1 className="pane-name">{sections().find((s) => s.id === id)!.label}</h1>
      </header>
      <Page id={id} level />
    </motion.div>
  );
}

export default function SettingsPane() {
  const { config } = useConfig();
  const { pendingSettingsSection, clearPendingSettingsSection } = useLayout();
  const { active, leave } = useSettingsTab();
  const section = useCurrentSection();
  const docked = useSidebarDocks() && !config.hideSidebar;
  const wide = useMediaQuery("(min-width: 860px)");
  const compact = !docked && !wide;

  const takeRequest = useEffectEvent(() => {
    if (pendingSettingsSection === null) return;
    showSection(resolveSection(pendingSettingsSection));
    clearPendingSettingsSection();
  });
  useLayoutEffect(() => takeRequest(), [pendingSettingsSection]);

  const [pane, hold] = useFloating();
  const onEscape = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || pane.current?.closest("[inert]")) return;
    e.preventDefault();
    if (compact && section) showSection(null);
    else leave();
  });
  useEffect(() => {
    if (!active) return;
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [active]);

  if (!compact) {
    const id = section ?? sections()[0].id;
    return (
      <div ref={hold} className="pane settings drag-region" data-testid="settings-pane" data-beside={!docked || undefined}>
        {!docked && <SettingsNav />}
        <Page key={id} id={id} />
      </div>
    );
  }
  return (
    <div ref={hold} className="pane settings" data-testid="settings-pane" data-compact>
      <div className="settings-level" inert={!!section}>
        <PaneHead sessionId="settings" title="Settings" />
        <div className="settings-scroll">
          <div className="settings-body">
            <SectionList />
          </div>
        </div>
      </div>
      <AnimatePresence initial={false}>{section && <Level key={section} id={section} />}</AnimatePresence>
    </div>
  );
}
