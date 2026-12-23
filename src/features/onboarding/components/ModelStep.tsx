import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { isCliAgentProvider } from "../../../services/ai/cliAgent/providers";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";
import type { AIProvider } from "../../../types";
import { ConnectionForm } from "../../settings/components/ConnectionForm";
import { PlanHelp } from "../../settings/components/PlanHelp";
import { allProviders, hereName, kindOf, startingModel } from "../../settings/providers";
import { useModelConfig } from "../../settings/useModelConfig";
import { useStandings } from "../../settings/useStanding";
import { ReadyModel } from "./ReadyModel";

/** What answers now, first what costs nothing extra, then what has a key. */
const RANK = { plan: 0, local: 1, server: 2, cloud: 3 };

export function ModelStep({ onAnswered }: { onAnswered: (name: string, seconds: number) => void }) {
  const models = useModelConfig();
  const [ids] = useState(allProviders);
  const providers = useStandings(ids.map(models.draftOf), true);
  const [view, setView] = useState<"ready" | "others" | AIProvider>("ready");
  const [added, setAdded] = useState<AIProvider | null>(null);
  const [asking, setAsking] = useState<AIProvider | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // One list that appears at once, instead of rows that push each other down.
  const [looked, setLooked] = useState(false);
  if (!looked && !providers.some((p) => p.asking)) setLooked(true);

  const all = ids.map((id, i) => ({ id, provider: providers[i], draft: models.draftOf(id) }));
  const ready = all
    .filter(({ provider }) => provider.ready)
    .sort((a, b) => Number(b.id === models.inUse) - Number(a.id === models.inUse) || RANK[kindOf(a.id)] - RANK[kindOf(b.id)]);
  const others = all.filter(({ provider }) => !provider.ready);

  const opened = all.find(({ id, provider }) => id === view && !provider.ready);
  const listing = !opened && (view === "others" || (looked && !ready.length));

  const focusFirst = useEffectEvent(() => {
    if (document.activeElement?.contains(box.current)) box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  });
  useEffect(() => focusFirst(), [looked, view]);

  if (opened) {
    const { id, provider, draft } = opened;
    const name = PROVIDER_NAMES[id];
    return (
      <div ref={box} className="setup-connect">
        <button type="button" className="setup-back" onClick={() => setView("others")}>
          <ChevronLeft aria-hidden />
          {name}
        </button>
        {isCliAgentProvider(id) ? (
          <PlanHelp id={id} installed={provider.text === "Not signed in"} askAgain={provider.askAgain} />
        ) : (
          <>
            {kindOf(id) === "local" && <p>Start {name} and it appears here by itself. If it runs on another computer, give its address.</p>}
            <ConnectionForm
              draft={draft}
              onSave={(connection) => {
                models.save(id, connection);
                setAdded(id);
              }}
            />
          </>
        )}
      </div>
    );
  }

  if (listing)
    return (
      <div ref={box} className="setup-connect">
        {ready.length > 0 ? (
          <button type="button" className="setup-back" onClick={() => setView("ready")}>
            <ChevronLeft aria-hidden />
            Other models
          </button>
        ) : (
          <p>Nothing answers on {hereName()} yet. Choose what you have.</p>
        )}
        <ul className="setup-others" data-testid="setup-others">
          {others.map(({ id }) => (
            <li key={id}>
              <button type="button" data-testid={`setup-connect-${id}`} onClick={() => setView(id)}>
                {PROVIDER_NAMES[id]}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <div ref={box}>
      <p>{looked ? "These are ready. Tron sends the one you choose a short message to make sure." : `Looking for models on ${hereName()}.`}</p>
      <ul className="providers setup-ready">
        {looked &&
          ready.map(({ id, provider, draft }, i) => {
            const chosen = { ...draft, model: startingModel(draft, provider.models) };
            return (
              <ReadyModel
                // One that was just named is asked at once, like one that was just added.
                key={`${id} ${chosen.model}`}
                draft={chosen}
                provider={provider}
                inUse={models.inUse === id}
                first={i === 0}
                start={added === id}
                waits={asking !== null && asking !== id}
                onAsking={(busy) => {
                  setAdded(null);
                  setAsking(busy ? id : null);
                }}
                onAnswered={(seconds) => {
                  models.save(id, { model: chosen.model }, true);
                  onAnswered(PROVIDER_NAMES[id], seconds);
                }}
                onNamed={(model) => models.save(id, { model })}
              />
            );
          })}
        {looked && others.length > 0 && (
          <li>
            <button type="button" className="text-link setup-more" disabled={!!asking} data-testid="setup-more" onClick={() => setView("others")}>
              Other models
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
