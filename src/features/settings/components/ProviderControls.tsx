import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Modal from "../../../components/ui/Modal";
import { Reveal } from "../../../components/ui/Reveal";
import { Select } from "../../../components/ui/Select";
import { getCloudProvider } from "../../../services/ai";
import { CLI_AGENT_PROVIDERS, isCliAgentProvider, resolveCliMode } from "../../../services/ai/cliAgent/providers";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";
import type { AIConfig } from "../../../types";
import { kindOf } from "../providers";
import type { ModelConfig } from "../useModelConfig";
import type { Provider } from "../useStanding";
import { ConnectionForm } from "./ConnectionForm";
import { ModelMenu } from "./ModelMenu";
import { PlanHelp } from "./PlanHelp";
import { ProviderTest } from "./ProviderTest";

const presetName = (model: string) =>
  model === "default" ? "Default model" : /^[a-z]+$/.test(model) ? model[0].toUpperCase() + model.slice(1) : model;

interface ProviderControlsProps {
  draft: AIConfig;
  provider: Provider;
  models: ModelConfig;
  /** Called once a key or an address was accepted for the first time. */
  onConnected: () => void;
}

/** What can be set for one provider. Every choice is saved the moment it is made. */
export function ProviderControls({ draft, provider, models, onConnected }: ProviderControlsProps) {
  const id = draft.provider;
  const kind = kindOf(id);
  const name = PROVIDER_NAMES[id];
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);

  // What is in use keeps its controls, also while it does not answer.
  const usable =
    models.inUse === id || (kind === "cloud" ? !!draft.apiKey : provider.ready || provider.check?.state === "ready");
  const favourites = models.ai.favoritedModels ?? [];
  const listed = provider.models.length ? provider.models : (getCloudProvider(id)?.defaultModels ?? []);

  const stopEditing = () => {
    setEditing(false);
    edit.current?.focus({ preventScroll: true });
  };
  const trouble =
    kind !== "local" || provider.check?.state !== "ready" ? ""
    : !provider.models.length ? `Add a model in ${name} and it appears here by itself.`
    : draft.model && !provider.models.includes(draft.model) ? `${name} no longer has ${draft.model}. Choose another model.`
    : "";

  return (
    <>
      <Reveal open={usable}>
        <div className="provider-part">
          <div className="provider-line">
            <ModelMenu
              provider={name}
              value={draft.model}
              models={listed}
              favourites={favourites}
              empty={kind === "server" ? "This server does not say which models it has. Type the name of one." : "No models found."}
              testIds={
                kind === "plan"
                  ? { trigger: "cli-model-select", input: "cli-model-custom" }
                  : { trigger: "model-select", input: "custom-model-input" }
              }
              nameOf={kind === "plan" ? presetName : undefined}
              onOpen={() => kind === "cloud" && void client.invalidateQueries({ queryKey: ["provider-check", id] })}
              onChoose={(model) => models.save(id, { model })}
              onFavourite={(model) =>
                models.limit({
                  favoritedModels: favourites.includes(model) ? favourites.filter((m) => m !== model) : [...favourites, model],
                })
              }
            />
            {isCliAgentProvider(id) && (
              <Select
                label={`What ${name} may do`}
                testId="cli-mode-select"
                value={resolveCliMode(id, draft.cliMode)}
                options={CLI_AGENT_PROVIDERS[id].modes.map((m) => ({ value: m.id, label: m.label, note: m.hint }))}
                onChange={(cliMode) => models.save(id, { cliMode })}
              />
            )}
          </div>
          {trouble && <p className="provider-hint">{trouble}</p>}
          <div className="provider-line">
            <ProviderTest config={draft} />
            {kind !== "plan" && (
              <span className="provider-more">
                <button ref={edit} type="button" className="button" data-kind="ghost" aria-expanded={editing} onClick={() => setEditing(!editing)}>
                  {kind === "cloud" ? "Change key" : "Change address"}
                </button>
                {kind !== "local" && (
                  <button type="button" className="button" data-kind="ghost" onClick={() => setRemoving(true)}>
                    Remove
                  </button>
                )}
              </span>
            )}
          </div>
          <Reveal open={editing}>
            <div className="provider-part">
              <ConnectionForm
                draft={draft}
                onCancel={stopEditing}
                onSave={(connection) => {
                  models.save(id, connection);
                  stopEditing();
                }}
              />
            </div>
          </Reveal>
        </div>
      </Reveal>

      <Reveal open={isCliAgentProvider(id) && !provider.ready && !!provider.text}>
        {isCliAgentProvider(id) && <PlanHelp id={id} installed={provider.text === "Not signed in"} askAgain={provider.askAgain} />}
      </Reveal>

      <Reveal open={kind !== "plan" && !usable && !provider.asking}>
        <div className="provider-part">
          {kind === "local" && <p className="provider-hint">Start {name} and it appears here by itself. If it runs on another computer, give its address.</p>}
          <ConnectionForm
            draft={draft}
            onSave={(connection) => {
              models.save(id, connection);
              onConnected();
            }}
          />
        </div>
      </Reveal>

      <Modal
        show={removing}
        onClose={() => setRemoving(false)}
        title={`Remove ${name}?`}
        description={`Its saved ${kind === "cloud" ? "key" : "address and key"} and model go with it.${
          models.inUse === id ? " Sessions that use it move to another model that is set up." : ""
        }`}
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setRemoving(false) },
          {
            label: "Remove",
            type: "danger",
            onClick: () => {
              setRemoving(false);
              models.remove(id);
            },
          },
        ]}
      />
    </>
  );
}
