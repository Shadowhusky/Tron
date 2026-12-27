import { useRef, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { Reveal } from "../../../components/ui/Reveal";
import { useMachines } from "../../../contexts/MachineContext";
import { useSlow } from "../../../hooks/useSlow";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";
import type { AIProvider } from "../../../types";
import { bringIntoView } from "../../../utils/bringIntoView";
import { isTouchDevice } from "../../../utils/platform";
import { whenDrawn } from "../../../utils/whenDrawn";
import { hereName, kindOf, startingModel } from "../providers";
import type { ModelConfig } from "../useModelConfig";
import { useStanding } from "../useStanding";
import { ProviderControls } from "./ProviderControls";

interface ProviderRowProps {
  id: AIProvider;
  models: ModelConfig;
  /** Whether somebody can see it. Nothing is checked behind their back. */
  looking: boolean;
  open: boolean;
  /** The row that was opened last. Only its button is coloured. */
  current: boolean;
  onToggle: () => void;
  onUse: () => void;
}

/** What the model in use means for sessions that are already open. */
function Reach({ id, models }: { id: AIProvider; models: ModelConfig }) {
  const { groups } = useMachines();
  const [moved, setMoved] = useState(false);
  const { others } = models;
  const elsewhere = kindOf(id) === "plan" && groups.some((g) => g.kind === "ssh" || g.kind === "remote");
  return (
    <>
      {elsewhere && (
        <p className="provider-hint">
          {PROVIDER_NAMES[id]} works on {hereName()} only. Sessions on other machines need another model.
        </p>
      )}
      {(others > 0 || moved) && (
        <p className="provider-hint">
          {moved ? "Every open session uses this model now." : `${others === 1 ? "1 open session uses" : `${others} open sessions use`} another model. `}
          {!moved && (
            <button
              type="button"
              className="text-link"
              onClick={() => {
                models.useEverywhere();
                setMoved(true);
              }}
            >
              Use this one there too
            </button>
          )}
        </p>
      )}
    </>
  );
}

export function ProviderRow({ id, models, looking, open, current, onToggle, onUse }: ProviderRowProps) {
  const row = useRef<HTMLElement>(null);
  const draft = models.draftOf(id);
  const provider = useStanding(draft, looking);
  const checking = useSlow(provider.asking);
  const name = PROVIDER_NAMES[id];
  const used = models.inUse === id;

  const soon = (selector: string, act: (it: HTMLElement) => void) => whenDrawn(() => row.current?.querySelector<HTMLElement>(selector), act);
  const focusSoon = (selector: string) => soon(selector, (it) => it.focus({ preventScroll: true }));

  const use = () => {
    const model = startingModel(draft, provider.models);
    if (!model) {
      if (!open) onToggle();
      // Its list is where to choose one, or to type its name.
      soon(".model-select", (it) => it.click());
      return;
    }
    models.save(id, { model }, true);
    onUse();
    focusSoon(".model-select");
  };

  const onOpened = () => {
    bringIntoView(row.current);
    // Somebody who opens this came to paste a key.
    if (kindOf(id) === "local" || isTouchDevice() || !row.current?.contains(document.activeElement)) return;
    row.current.querySelector<HTMLElement>(".connection input")?.focus({ preventScroll: true });
  };

  const heading = (
    <>
      <b>{name}</b>
      <small>{provider.text || (checking && "Checking")}</small>
    </>
  );
  return (
    <section ref={row} className="provider" data-testid={`provider-${id}`} data-open={open || used || undefined} aria-label={name}>
      <header className="provider-head">
        {used ? (
          <div className="provider-name">{heading}</div>
        ) : (
          <button type="button" className="provider-name" aria-expanded={open} onClick={onToggle}>
            {heading}
          </button>
        )}
        <span className="provider-end">
          {used ? (
            <>
              <Check aria-hidden />
              In use
            </>
          ) : provider.ready ? (
            <button
              type="button"
              className="button"
              data-kind={open && current ? "primary" : undefined}
              data-testid={`use-${id}`}
              aria-label={`Use ${name}`}
              onClick={use}
            >
              Use
            </button>
          ) : (
            !provider.asking && <ChevronRight aria-hidden />
          )}
        </span>
      </header>
      <Reveal open={open || used} onOpened={onOpened}>
        <div className="provider-body">
          <ProviderControls draft={draft} provider={provider} models={models} onConnected={() => focusSoon(".provider-end button")} />
          {used && <Reach id={id} models={models} />}
        </div>
      </Reveal>
    </section>
  );
}
