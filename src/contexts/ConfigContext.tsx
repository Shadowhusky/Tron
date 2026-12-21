import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from "react";
import type { TronConfig, HotkeyMap, AIBehavior } from "../types";
import { DEFAULT_HOTKEYS, withDefaults } from "../constants/hotkeys";
import { STORAGE_KEYS } from "../constants/storage";
import { aiService } from "../services/ai";

export const DEFAULT_AI_BEHAVIOR: AIBehavior = {
  ghostText: true,
  autoDetect: true,
  adviceMode: true,
  aiTabTitles: true,
  inputHints: true,
};

const DEFAULT_CONFIG: TronConfig = {
  hotkeys: { ...DEFAULT_HOTKEYS },
  webServer: { enabled: false, port: 3888, expose: true },
};

interface ConfigContextType {
  config: TronConfig;
  hotkeys: HotkeyMap;
  aiBehavior: AIBehavior;
  updateConfig: (partial: Partial<TronConfig>) => void;
  updateHotkey: (action: string, combo: string) => void;
  updateAIBehavior: (partial: Partial<AIBehavior>) => void;
  resetHotkeys: () => void;
  isLoaded: boolean;
}

const ConfigContext = createContext<ConfigContextType | null>(null);

/** Build config from localStorage (migration path) */
function migrateFromLocalStorage(): TronConfig {
  const config: TronConfig = { ...DEFAULT_CONFIG };
  try {
    const aiRaw = localStorage.getItem(STORAGE_KEYS.AI_CONFIG);
    if (aiRaw) config.ai = JSON.parse(aiRaw);
    const provRaw = localStorage.getItem(STORAGE_KEYS.PROVIDER_CONFIGS);
    if (provRaw) config.providerConfigs = JSON.parse(provRaw);
    const theme = localStorage.getItem(STORAGE_KEYS.THEME);
    if (theme) config.theme = theme;
    const configured = localStorage.getItem(STORAGE_KEYS.CONFIGURED);
    if (configured) config.configured = configured === "true";
    const tutorialDone = localStorage.getItem(STORAGE_KEYS.TUTORIAL_COMPLETED);
    if (tutorialDone) config.tutorialCompleted = tutorialDone === "true";
  } catch (e) {
    console.warn("Config migration from localStorage failed:", e);
  }
  return config;
}

export const ConfigProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [config, setConfig] = useState<TronConfig>(DEFAULT_CONFIG);
  const [isLoaded, setIsLoaded] = useState(false);
  const writeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [saveFailed, setSaveFailed] = useState(false);
  const pending = useRef(Promise.resolve());
  const revision = useRef(0);
  const persistConfig = useCallback((cfg: TronConfig, immediate = false) => {
    if (writeTimerRef.current) clearTimeout(writeTimerRef.current);
    const id = ++revision.current;
    const write = () => {
      pending.current = pending.current.then(async () => {
        if (id !== revision.current) return;
        try {
          const ok = await window.electron?.ipcRenderer?.writeConfig?.(
            cfg as Record<string, unknown>,
          );
          if (id === revision.current) setSaveFailed(ok !== true);
        } catch {
          if (id === revision.current) setSaveFailed(true);
        }
      });
    };
    if (immediate) write();
    else writeTimerRef.current = setTimeout(write, 300);
  }, []);

  // Load config from file on mount
  useEffect(() => {
    const load = async () => {
      try {
        const fileConfig = await window.electron?.ipcRenderer?.readConfig?.();
        if (fileConfig) {
          // Ensure hotkeys have all defaults filled in
          const merged: TronConfig = {
            ...fileConfig,
            hotkeys: withDefaults(fileConfig.hotkeys as Partial<HotkeyMap> | undefined),
          };
          if (merged.ai) aiService.saveConfig(merged.ai);
          if (merged.providerConfigs) {
            try {
              localStorage.setItem(
                STORAGE_KEYS.PROVIDER_CONFIGS,
                JSON.stringify(merged.providerConfigs),
              );
            } catch {
              /* private mode */
            }
          }
          setConfig(merged);
        } else {
          // No config file — migrate from localStorage and write
          const migrated = migrateFromLocalStorage();
          setConfig(migrated);
          persistConfig(migrated, true);
        }
      } catch {
        // Fallback: try localStorage migration (web mode, no Electron)
        setConfig(migrateFromLocalStorage());
      }
      setIsLoaded(true);
    };
    load();
  }, []);

  const updateConfig = useCallback(
    (partial: Partial<TronConfig>) => {
      setConfig((prev) => {
        const next = { ...prev, ...partial };
        // A user can immediately reload after choosing a theme or a provider.
        persistConfig(
          next,
          !!partial.providerConfigs ||
            partial.configured !== undefined ||
            partial.theme !== undefined,
        );
        if (partial.providerConfigs) {
          try {
            localStorage.setItem(
              STORAGE_KEYS.PROVIDER_CONFIGS,
              JSON.stringify(partial.providerConfigs),
            );
          } catch {
            /* private mode */
          }
        }
        // Mirror critical flags to localStorage as fallback for web mode reconnects
        if (partial.configured !== undefined) {
          try {
            localStorage.setItem(
              STORAGE_KEYS.CONFIGURED,
              String(partial.configured),
            );
          } catch {
            /* private mode */
          }
        }
        if (partial.tutorialCompleted !== undefined) {
          try {
            localStorage.setItem(
              STORAGE_KEYS.TUTORIAL_COMPLETED,
              String(partial.tutorialCompleted),
            );
          } catch {
            /* private mode */
          }
        }
        return next;
      });
    },
    [persistConfig],
  );

  const updateHotkey = useCallback(
    (action: string, combo: string) => {
      setConfig((prev) => {
        const next = {
          ...prev,
          hotkeys: { ...DEFAULT_HOTKEYS, ...prev.hotkeys, [action]: combo },
        };
        persistConfig(next);
        return next;
      });
    },
    [persistConfig],
  );

  const resetHotkeys = useCallback(() => {
    setConfig((prev) => {
      const next = { ...prev, hotkeys: { ...DEFAULT_HOTKEYS } };
      persistConfig(next);
      return next;
    });
  }, [persistConfig]);

  const updateAIBehavior = useCallback(
    (partial: Partial<AIBehavior>) => {
      setConfig((prev) => {
        const next = {
          ...prev,
          aiBehavior: {
            ...DEFAULT_AI_BEHAVIOR,
            ...prev.aiBehavior,
            ...partial,
          },
        };
        persistConfig(next);
        return next;
      });
    },
    [persistConfig],
  );

  const hotkeys = config.hotkeys || DEFAULT_HOTKEYS;
  const aiBehavior = useMemo(
    () => ({ ...DEFAULT_AI_BEHAVIOR, ...config.aiBehavior }),
    [config.aiBehavior],
  );

  return (
    <ConfigContext.Provider
      value={{
        config,
        hotkeys,
        aiBehavior,
        updateConfig,
        updateHotkey,
        updateAIBehavior,
        resetHotkeys,
        isLoaded,
      }}
    >
      {children}
      {saveFailed && (
        <div role="alert" className="config-error">
          Settings could not be saved to the host.{" "}
          <button onClick={() => persistConfig(config, true)}>Retry</button>
        </div>
      )}
    </ConfigContext.Provider>
  );
};

export const useConfig = () => {
  const ctx = useContext(ConfigContext);
  if (!ctx) throw new Error("useConfig must be used within ConfigProvider");
  return ctx;
};

export { ConfigContext };
