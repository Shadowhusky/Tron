import { useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Reveal } from "../../../components/ui/Reveal";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";
import type { AIProvider } from "../../../types";
import { arrowFocus } from "../../../utils/arrowFocus";
import { bringIntoView } from "../../../utils/bringIntoView";
import { allProviders, COMMON, kindOf } from "../providers";
import { useModelConfig, type ModelConfig } from "../useModelConfig";
import { useSettingsTab } from "../useSettingsTab";
import { ModelRoom } from "./ModelRoom";
import { ProviderRow } from "./ProviderRow";

/** The one in use first, then the common ones and everything that is set up. */
function arrange({ inUse, isSaved }: ModelConfig) {
  const rest = allProviders().filter((id) => id !== inUse);
  const near = rest.filter((id) => COMMON.includes(id) || isSaved(id));
  return { near: inUse ? [inUse, ...near] : near, far: rest.filter((id) => !near.includes(id)) };
}

function others(ids: AIProvider[]) {
  const named = ids.filter((id) => kindOf(id) !== "server").map((id) => PROVIDER_NAMES[id]);
  return named.length < ids.length ? `${named.join(", ")} or your own server` : named.join(", ");
}

export function Models() {
  const models = useModelConfig();
  const { active } = useSettingsTab();
  // Decided once, so choosing another model does not reorder the rows under somebody's pointer.
  const [{ near, far }] = useState(() => arrange(models));
  const [open, setOpen] = useState<AIProvider[]>([]);
  const [current, setCurrent] = useState<AIProvider | null>(null);
  const [more, setMore] = useState(false);
  const moreRows = useRef<HTMLElement>(null);
  const place = (id: AIProvider) => [...near, ...far].indexOf(id);

  // Only rows further down close by themselves. Closing one above would pull this one away.
  const openFrom = (id: AIProvider) => {
    const above = [...open, ...(models.inUse ? [models.inUse] : [])].filter((o) => place(o) < place(id));
    return [...new Set([...above, id])];
  };
  const toggle = (id: AIProvider) => {
    const closes = open.includes(id);
    setOpen(closes ? open.filter((o) => o !== id) : openFrom(id));
    setCurrent(closes ? null : id);
  };
  const use = (id: AIProvider) => {
    setOpen(openFrom(id));
    setCurrent(null);
  };

  const row = (id: AIProvider) => (
    <ProviderRow
      key={id}
      id={id}
      models={models}
      looking={active}
      open={open.includes(id)}
      current={current === id}
      onToggle={() => toggle(id)}
      onUse={() => use(id)}
    />
  );
  return (
    <>
      <div className="providers" onKeyDown={(e) => arrowFocus(e, "button.provider-name")}>
        {near.map(row)}
        {far.length > 0 && (
          <section ref={moreRows}>
            <header className="provider provider-head">
              <button type="button" className="provider-name" data-testid="more-providers" aria-expanded={more} onClick={() => setMore(!more)}>
                <b>Other providers</b>
                <small>{others(far)}</small>
              </button>
              <span className="provider-end">
                <ChevronRight aria-hidden />
              </span>
            </header>
            <Reveal open={more} onOpened={() => bringIntoView(moreRows.current)}>
              {far.map(row)}
            </Reveal>
          </section>
        )}
      </div>
      {models.inUse && kindOf(models.inUse) !== "plan" && (
        <section className="settings-group">
          <ModelRoom models={models} />
        </section>
      )}
    </>
  );
}
