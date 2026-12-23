import { useEffect, useRef, type KeyboardEvent } from "react";
import { ChevronLeft } from "lucide-react";
import { showSection, useCurrentSection } from "../currentSection";
import { sections } from "../sections";
import { useSettingsTab } from "../useSettingsTab";
import { softly } from "../../../utils/softly";

/** Takes the place of the sessions in the sidebar while settings are open. */
export function SettingsNav() {
  const { leave } = useSettingsTab();
  const current = useCurrentSection() ?? sections()[0].id;
  const nav = useRef<HTMLDivElement>(null);
  const focusRow = (id: string) =>
    nav.current?.querySelector<HTMLElement>(`[data-section="${id}"]`)?.focus({ preventScroll: true });

  useEffect(() => {
    const held = document.activeElement;
    const nowhere = !held || held === document.body || held.closest(".workspace-tab:not([data-active])");
    if (nowhere) nav.current?.querySelector<HTMLElement>("[aria-current]")?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const list = sections();
    const next = list[list.findIndex((s) => s.id === current) + step];
    if (!next) return;
    softly(() => showSection(next.id));
    focusRow(next.id);
  };

  return (
    <div ref={nav} className="settings-nav drag-region" onKeyDown={onKeyDown}>
      <button type="button" className="settings-back" data-testid="settings-back" onClick={leave}>
        <ChevronLeft aria-hidden />
        Settings
      </button>
      {sections().map(({ id, label }) => (
        <button
          key={id}
          type="button"
          className="settings-nav-row"
          data-testid={`settings-nav-${id}`}
          data-section={id}
          aria-current={id === current ? "page" : undefined}
          onClick={() => id !== current && softly(() => showSection(id))}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
