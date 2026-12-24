import { useEffect, useRef } from "react";
import { ChevronRight } from "lucide-react";
import { useConfig } from "../../../contexts/ConfigContext";
import { useTheme } from "../../../contexts/ThemeContext";
import { arrowFocus } from "../../../utils/arrowFocus";
import { isElectronApp } from "../../../utils/platform";
import { showSection, useCurrentSection } from "../currentSection";
import { LOOKS } from "../looks";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";

import { sections, type SectionId } from "../sections";
import { useModelConfig } from "../useModelConfig";

/** The first level on small screens, with what each section is set to now. */
export function SectionList() {
  const current = useCurrentSection();
  const { theme } = useTheme();
  const { config } = useConfig();
  const { inUse } = useModelConfig();
  const list = useRef<HTMLDivElement>(null);
  const opened = useRef(current);

  useEffect(() => {
    if (current) opened.current = current;
    else list.current?.querySelector<HTMLElement>(`[data-section="${opened.current}"]`)?.focus({ preventScroll: true });
  }, [current]);

  const now: Partial<Record<SectionId, string>> = {
    models: inUse ? PROVIDER_NAMES[inUse] : "Not set up",
    appearance: LOOKS.find((look) => look.theme === theme)?.label,
    ...(isElectronApp() && { "remote-access": config.webServer?.enabled === false ? "Off" : "On" }),
  };
  return (
    <div ref={list} className="settings-list" onKeyDown={(e) => arrowFocus(e, "button")}>
      {sections().map(({ id, label }) => (
        <button key={id} type="button" data-testid={`settings-nav-${id}`} data-section={id} onClick={() => showSection(id)}>
          <span>{label}</span>
          <small>{now[id]}</small>
          <ChevronRight aria-hidden />
        </button>
      ))}
    </div>
  );
}
