import { memo, useId, useRef, useState, type KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useAgent } from "../../contexts/AgentContext";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useFocusReturn } from "../../hooks/useFocusReturn";
import { useAllConfiguredModels } from "../../hooks/useModels";
import { useRealMove } from "../../hooks/useRealMove";
import { aiService } from "../../services/ai";
import { isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import { PROVIDER_NAMES, presetName } from "../../services/ai/providerNames";
import type { AIModel } from "../../types";
import { isTouchDevice } from "../../utils/platform";
import { keepFocus } from "./Key";
import { configFor } from "./useSessionContext";

const MOST_FOUND = 50;
const MOST_OF_EACH = 3;

interface Group {
  name: string;
  models: AIModel[];
}

const same = (a: Pick<AIModel, "name" | "provider">, b: Pick<AIModel, "name" | "provider">) => a.name === b.name && a.provider === b.provider;
const shortName = ({ name, provider }: Pick<AIModel, "name" | "provider">) =>
  isCliAgentProvider(provider) ? presetName(name) : name.split("/").pop() || name;

/** The one in use and the starred ones first, then a few of every provider. Looking for one searches them all. */
function groupModels(models: AIModel[], query: string, current: Pick<AIModel, "name" | "provider">, starred: string[]): Group[] {
  const byProvider = (list: AIModel[], most: number): Group[] =>
    [...new Set(list.map((m) => m.provider))].map((provider) => ({
      name: PROVIDER_NAMES[provider],
      models: list.filter((m) => m.provider === provider).slice(0, most),
    }));
  const wanted = query.trim().toLowerCase();
  if (wanted) {
    const found = models.filter((m) => `${m.name} ${PROVIDER_NAMES[m.provider]}`.toLowerCase().includes(wanted));
    return byProvider(found.slice(0, MOST_FOUND), MOST_FOUND);
  }
  const first = models.filter((m) => same(m, current) || starred.includes(m.name));
  const rest = models.filter((m) => !first.includes(m));
  return [...(first.length ? [{ name: "", models: first }] : []), ...byProvider(rest, MOST_OF_EACH)];
}

/** The model a session asks, and how it is called on screen. */
export function useCurrentModel(sessionId: string) {
  const { sessions } = useLayout();
  const { data: models = [] } = useAllConfiguredModels();
  const common = aiService.getConfig();
  const own = sessions.get(sessionId)?.aiConfig;
  const current = { name: own?.model || common.model || "", provider: own?.provider || common.provider };
  const name = current.name === "default" ? PROVIDER_NAMES[current.provider] : shortName(current);
  return { models, current, label: models.length ? name || "Choose a model" : "Add a model" };
}

interface ModelsProps {
  sessionId: string;
  /** The model can think before it answers. */
  thinks: boolean;
}

interface ModelMenuProps extends ModelsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const ModelMenu = memo(function ModelMenu({ sessionId, thinks, open, onOpenChange }: ModelMenuProps) {
  const { openSettingsTab } = useLayout();
  const { models, label, current } = useCurrentModel(sessionId);
  const focus = useFocusReturn((e) => isTouchDevice() && e.preventDefault());
  const queries = useQueryClient();

  if (!models.length)
    return (
      <button type="button" className="box-model" data-testid="model-selector" onPointerDown={keepFocus} onClick={() => openSettingsTab("ai")}>
        <span>{label}</span>
      </button>
    );
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) void queries.invalidateQueries({ queryKey: ["allConfiguredModels"] });
      }}
    >
      <Popover.Trigger asChild>
        <button type="button" className="box-model" data-testid="model-selector" aria-label={`Model: ${label}`} title={current.name} onPointerDown={keepFocus}>
          <span>{label}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          role="dialog"
          aria-label="Models"
          data-testid="model-menu"
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={8}
          className="menu session-models tron-pop"
          {...focus}
        >
          <Models sessionId={sessionId} thinks={thinks} onDone={() => onOpenChange(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
});

function Models({ sessionId, thinks, onDone }: ModelsProps & { onDone: () => void }) {
  const { models, current } = useCurrentModel(sessionId);
  const { updateSessionConfig, openSettingsTab } = useLayout();
  const { config } = useConfig();
  const { thinkingEnabled, setThinkingEnabled } = useAgent(sessionId);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const moved = useRealMove();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const groups = groupModels(models, query, current, aiService.getConfig().favoritedModels ?? []);
  const rows = groups.flatMap((g) => g.models);

  const choose = (model: AIModel | undefined) => {
    if (!model) return;
    updateSessionConfig(sessionId, configFor(model, config.providerConfigs));
    onDone();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && rows.length) {
      e.preventDefault();
      const next = (at + step + rows.length) % rows.length;
      setAt(next);
      list.current?.querySelector(`#${CSS.escape(`${id}-${next}`)}`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(rows[at]);
    }
  };

  return (
    <>
      <input
        value={query}
        role="combobox"
        aria-expanded
        aria-controls={id}
        aria-activedescendant={rows.length ? `${id}-${at}` : undefined}
        aria-label="Find a model"
        placeholder="Find a model"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onKeyDown={onKeyDown}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
      />
      <div ref={list} id={id} role="listbox" aria-label="Models">
        {groups.map((group) => (
          <div key={group.name} role="group" aria-label={group.name || "In use and starred"}>
            {group.name && <h3>{group.name}</h3>}
            {group.models.map((model) => {
              const i = rows.indexOf(model);
              return (
                <button
                  key={`${model.provider}/${model.name}`}
                  type="button"
                  id={`${id}-${i}`}
                  role="option"
                  tabIndex={-1}
                  className="menu-item"
                  data-current={i === at || undefined}
                  data-testid={`model-option-${model.name}`}
                  aria-selected={same(model, current)}
                  title={model.name}
                  onPointerMove={(e) => moved(e) && setAt(i)}
                  onClick={() => choose(model)}
                >
                  <Check aria-hidden />
                  <span>{shortName(model)}</span>
                  {!group.name && <small>{PROVIDER_NAMES[model.provider]}</small>}
                </button>
              );
            })}
          </div>
        ))}
        {!rows.length && <p className="menu-note">No model is called that.</p>}
      </div>
      <footer>
        {thinks && (
          <button type="button" role="switch" className="menu-item" aria-checked={thinkingEnabled} onClick={() => setThinkingEnabled(!thinkingEnabled)}>
            <span>Think before answering</span>
            <i className="switch" aria-hidden />
          </button>
        )}
        <button type="button" className="menu-item" onClick={() => { onDone(); openSettingsTab("ai"); }}>
          <span>Model settings</span>
        </button>
      </footer>
    </>
  );
}
