import { useState } from "react";
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  LoaderCircle,
  RefreshCw,
  Search,
  Star,
  Server,
  Cloud,
  Plug,
  SquareTerminal,
} from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import type { AIProvider } from "../../../types";
import {
  getCloudProvider,
  getCloudProviderList,
  providerUsesBaseUrl,
} from "../../../services/ai";
import {
  CLI_AGENT_PROVIDERS,
  CLI_AGENT_PROVIDER_IDS,
  isCliAgentProvider,
} from "../../../services/ai/cliAgent/providers";
import { isElectronApp } from "../../../utils/platform";
import { CliProviderSettings } from "./CliProviderSettings";
import {
  localAddresses,
  providerIssue,
} from "../../../services/ai/providerSetup";
import type { useProviderSetup } from "./useProviderSetup";

type Setup = ReturnType<typeof useProviderSetup>;
export function ProviderSetup({
  setup,
  wizard = false,
}: {
  setup: Setup;
  wizard?: boolean;
}) {
  const { draft, change, select, status, models, scanning, scanHint } = setup;
  const { provider } = draft;
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const local = localAddresses[provider];
  const cli = isCliAgentProvider(provider);
  const custom = providerUsesBaseUrl(provider) && !local;
  const Icon = cli ? SquareTerminal : local ? Server : custom ? Plug : Cloud;
  const fallback = getCloudProvider(provider)?.defaultModels || [];
  const choices = models.length ? models : fallback;
  const favorites = draft.favoritedModels || [];
  const hint = cli
    ? "Use your existing CLI login in Agent mode."
    : local
      ? isElectronApp()
        ? "Run models on this computer."
        : "Use a model server reachable from the Tron host."
      : custom
        ? "Point Tron at your own compatible endpoint."
        : "Requests go to the selected cloud provider.";
  const filtered = choices
    .filter((n) => n.toLowerCase().includes(query.toLowerCase()))
    .sort(
      (a, b) => Number(favorites.includes(b)) - Number(favorites.includes(a)),
    );
  const issue = providerIssue(draft);
  return (
    <div className="provider-setup">
      <div className="provider-fields">
        <label className="provider-wide">
          <span>Provider</span>
          <div className="provider-control">
            <Icon size={17} />
            <select
              aria-label="Provider"
              data-testid={
                wizard ? "onboarding-provider-select" : "provider-select"
              }
              value={provider}
              onChange={(e) => {
                setVisible(false);
                setQuery("");
                select(e.target.value as AIProvider);
              }}
            >
              <optgroup label="Local">
                <option value="ollama">Ollama</option>
                <option value="lmstudio">LM Studio</option>
              </optgroup>
              <optgroup label="Cloud">
                {getCloudProviderList()
                  .filter(({ id }) => !providerUsesBaseUrl(id))
                  .map(({ id, info }) => (
                    <option key={id} value={id}>
                      {info.label}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Subscription">
                {CLI_AGENT_PROVIDER_IDS.map((id) => (
                  <option key={id} value={id}>
                    {CLI_AGENT_PROVIDERS[id].label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Custom endpoints">
                <option value="openai-compat">OpenAI Compatible</option>
                <option value="anthropic-compat">Anthropic Compatible</option>
              </optgroup>
            </select>
            <ChevronDown size={16} />
          </div>
          <small>{hint}</small>
        </label>
        {isCliAgentProvider(provider) ? (
          <div className="provider-wide cli-fields">
            <CliProviderSettings
              key={provider}
              provider={provider}
              model={draft.model}
              mode={draft.cliMode}
              onChange={change}
              labelClass="text-xs"
              inputClass="provider-input"
              selectClass="provider-input"
              mutedClass="text-xs"
            />
          </div>
        ) : (
          <>
            {providerUsesBaseUrl(provider) && (
              <label>
                <span>Server URL</span>
                <input
                  type="url"
                  data-testid="base-url-input"
                  className="provider-input"
                  value={draft.baseUrl ?? ""}
                  placeholder={local || "https://api.example.com/v1"}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  onChange={(e) => change({ baseUrl: e.target.value })}
                />
              </label>
            )}
            <label
              className={!providerUsesBaseUrl(provider) ? "provider-wide" : ""}
            >
              <span>
                API key {providerUsesBaseUrl(provider) && <em>Optional</em>}
              </span>
              <div className="provider-control">
                <input
                  data-testid="api-key-input"
                  type={visible ? "text" : "password"}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={draft.apiKey ?? ""}
                  placeholder={
                    providerUsesBaseUrl(provider)
                      ? "If required by server"
                      : "Paste your API key"
                  }
                  onChange={(e) => change({ apiKey: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={visible ? "Hide key" : "Show key"}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>
            <div className="provider-wide provider-model">
              <div className="provider-model-heading">
                <span>Model</span>
                <button
                  type="button"
                  onClick={() => void setup.discover()}
                  disabled={scanning || status.kind === "testing"}
                  data-testid="base-url-confirm"
                >
                  <RefreshCw
                    size={13}
                    className={scanning ? "animate-spin" : ""}
                  />
                  {scanning ? "Finding models…" : "Find models"}
                </button>
              </div>
              <div className="provider-control">
                <input
                  aria-label="Model ID"
                  data-testid="custom-model-input"
                  autoComplete="off"
                  spellCheck={false}
                  value={draft.model}
                  autoCapitalize="off"
                  placeholder={
                    getCloudProvider(provider)?.placeholder ||
                    "Enter a model ID"
                  }
                  onChange={(e) => change({ model: e.target.value })}
                />
                {draft.model && !wizard && (
                  <button
                    type="button"
                    title="Favorite model"
                    aria-pressed={favorites.includes(draft.model)}
                    onClick={() =>
                      change({
                        favoritedModels: favorites.includes(draft.model)
                          ? favorites.filter((n) => n !== draft.model)
                          : [...favorites, draft.model],
                      })
                    }
                  >
                    <Star
                      size={16}
                      fill={
                        favorites.includes(draft.model)
                          ? "currentColor"
                          : "none"
                      }
                    />
                  </button>
                )}
                <Popover.Root
                  onOpenChange={(open) => {
                    if (!open) setQuery("");
                    else if (!choices.length && !scanning)
                      void setup.discover();
                  }}
                >
                  <Popover.Trigger
                    className="browse-models"
                    title="Choose model"
                    aria-label="Choose model"
                  >
                    <ChevronDown size={16} />
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      className="provider-model-menu tron-pop"
                      sideOffset={5}
                      align="end"
                      collisionPadding={12}
                      aria-label="Available models"
                    >
                      <div className="provider-control">
                        <Search size={15} />
                        <input
                          placeholder="Filter models"
                          aria-label="Filter models"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      </div>
                      <div>
                        {filtered.slice(0, 100).map((name) => (
                          <Popover.Close
                            data-testid={"model-item-" + name}
                            key={name}
                            onClick={() => change({ model: name })}
                          >
                            <span className="truncate">{name}</span>
                            {favorites.includes(name) && <Star size={13} />}
                            {draft.model === name && <Check size={15} />}
                          </Popover.Close>
                        ))}
                      </div>
                      {!filtered.length && (
                        <p>
                          {scanning
                            ? "Finding models…"
                            : query
                              ? "No matching models"
                              : scanHint ||
                                "Enter a model ID in the field above."}
                        </p>
                      )}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              </div>
              <small role="status">
                {scanHint ||
                  (models.length
                    ? models.length +
                      " available · Open the list to choose a model."
                    : choices.length
                      ? "Select a suggested model or enter its ID."
                      : "Find available models or enter the exact model ID.")}
              </small>
            </div>
          </>
        )}
      </div>
      <div className="provider-check" data-state={status.kind}>
        <button
          type="button"
          data-testid="test-connection-button"
          disabled={scanning}
          onClick={() =>
            status.kind === "testing" ? setup.cancel() : void setup.test()
          }
        >
          {status.kind === "testing" ? (
            <LoaderCircle className="animate-spin" size={14} />
          ) : (
            <Plug size={15} />
          )}
          {status.kind === "testing" ? "Cancel test" : "Test connection"}
        </button>
        <span role="status" data-testid="test-status">
          {status.message ||
            issue ||
            (cli
              ? "Check installation and login."
              : "Sends a short test prompt. Provider charges may apply.")}
        </span>
      </div>
    </div>
  );
}
