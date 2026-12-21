import { STORAGE_KEYS } from "../../constants/storage";
import type { AIConfig, TronConfig } from "../../types";

type Known = Partial<AIConfig>;

/** For `JSON.stringify`: keys belong in the settings file, never in the storage of the page. */
export const withoutKeys = (name: string, value: unknown) => (name === "apiKey" ? undefined : value);

function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? {};
  } catch {
    return {};
  }
}

/** Older versions kept keys in the page as well: for the model in use, for every provider and for every session. */
function storedKeys(): Known[] {
  const providers = Object.entries<Known>(read(STORAGE_KEYS.PROVIDER_CONFIGS));
  return [
    read(STORAGE_KEYS.AI_CONFIG),
    ...providers.map(([provider, saved]) => ({ ...saved, provider })),
    ...Object.values<Known>(read(STORAGE_KEYS.LAYOUT).sessionConfigs ?? {}),
  ].filter((known) => known?.provider && known.apiKey);
}

/** Adds the keys that only the page has. The same settings when there are none. */
export function withStoredKeys(config: TronConfig, stored = storedKeys()): TronConfig {
  const { ai } = config;
  let providerConfigs = config.providerConfigs ?? {};
  let found = false;
  for (const { provider, model, apiKey, baseUrl, cliMode } of stored) {
    const saved = providerConfigs[provider!];
    if (saved?.apiKey || (saved && (saved.baseUrl ?? "") !== (baseUrl ?? ""))) continue;
    providerConfigs = { ...providerConfigs, [provider!]: { model, baseUrl, cliMode, ...saved, apiKey } };
    found = true;
  }
  if (!found) return config;
  const own = ai && !ai.apiKey ? providerConfigs[ai.provider] : undefined;
  const same = own && (own.baseUrl ?? "") === (ai?.baseUrl ?? "");
  return { ...config, providerConfigs, ...(ai && same && { ai: { ...ai, apiKey: own.apiKey } }) };
}

/** Once they are safe in the settings file. */
export function forgetStoredKeys() {
  try {
    localStorage.removeItem(STORAGE_KEYS.PROVIDER_CONFIGS);
    for (const key of [STORAGE_KEYS.AI_CONFIG, STORAGE_KEYS.LAYOUT]) {
      const text = localStorage.getItem(key);
      if (text?.includes('"apiKey"')) localStorage.setItem(key, JSON.stringify(JSON.parse(text), withoutKeys));
    }
  } catch {
    // Storage that cannot be used holds no keys either.
  }
}
