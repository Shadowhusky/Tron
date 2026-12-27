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
import { forgetStoredKeys, withStoredKeys } from "../services/ai/storedKeys";
import { memory } from "../services/memory";
import { useNotKept } from "../services/notKept";

export const DEFAULT_AI_BEHAVIOR: AIBehavior = {
  ghostText: true,
  agentsComeBack: true,
  staysAwake: true,
  autoDetect: true,
  adviceMode: true,
  aiTabTitles: true,
  inputHints: true,
};

/** How long to wait before asking a host again that did not answer. */
const ASK_AGAIN = 3000;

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
    const aiRaw = memory.get(STORAGE_KEYS.AI_CONFIG);
    if (aiRaw) config.ai = JSON.parse(aiRaw);
    const theme = memory.get(STORAGE_KEYS.THEME);
    if (theme) config.theme = theme;
    const configured = memory.get(STORAGE_KEYS.CONFIGURED);
    if (configured) config.configured = configured === "true";
    const tutorialDone = memory.get(STORAGE_KEYS.TUTORIAL_COMPLETED);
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
  const notKept = useNotKept();
  const [reason, setReason] = useState(notKept);
  // The computer keeps trying, and once that is over it has the settings too.
  if (reason !== notKept) {
    setReason(notKept);
    if (!notKept) setSaveFailed(false);
  }
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const revision = useRef(0);
  // Nothing is written over a file that has not been read. What is changed before that goes on top of it.
  const loaded = useRef(false);
  const fallback = useRef(DEFAULT_CONFIG);
  const early = useRef<Partial<TronConfig>>({});
  /** What is not on the disk yet. A page that goes away sends it at once. */
  const unsaved = useRef<TronConfig | null>(null);
  useEffect(() => {
    const send = () => {
      if (unsaved.current) void window.electron?.ipcRenderer?.writeConfig?.(unsaved.current as Record<string, unknown>)?.catch(() => {});
    };
    const stop = new AbortController();
    // Phones only tell of the second.
    for (const event of ["beforeunload", "pagehide"]) window.addEventListener(event, send, { signal: stop.signal });
    return () => stop.abort();
  }, []);

  const save = useCallback((cfg: TronConfig) => {
    const id = ++revision.current;
    const turn = pending.current.then(async () => {
      if (id !== revision.current) return false;
      let ok: boolean | undefined;
      try {
        ok = await window.electron?.ipcRenderer?.writeConfig?.(cfg as Record<string, unknown>);
      } catch {
        ok = false;
      }
      if (ok && unsaved.current === cfg) unsaved.current = null;
      if (id === revision.current) setSaveFailed(ok !== true);
      return ok === true;
    });
    pending.current = turn;
    return turn;
  }, []);

  const persistConfig = useCallback((cfg: TronConfig, immediate = false) => {
    if (writeTimerRef.current) clearTimeout(writeTimerRef.current);
    if (!loaded.current) {
      const known = Object.entries(fallback.current);
      early.current = Object.fromEntries(Object.entries(cfg).filter(([name, value]) => !known.some((own) => own[0] === name && own[1] === value)));
      return;
    }
    unsaved.current = cfg;
    if (immediate) void save(cfg);
    else writeTimerRef.current = setTimeout(() => void save(cfg), 300);
  }, [save]);

  // Load config from file on mount
  useEffect(() => {
    let again: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const file = await window.electron?.ipcRenderer?.readConfig?.();
        const changes = early.current;
        const own: TronConfig = file
          ? // Ensure hotkeys have all defaults filled in
            { ...file, hotkeys: withDefaults(file.hotkeys as Partial<HotkeyMap> | undefined), ...changes }
          : { ...migrateFromLocalStorage(), ...changes };
        const next = withStoredKeys(own);
        loaded.current = true;
        if (next.ai) aiService.saveConfig(next.ai);
        aiService.saveProviders(next.providerConfigs);
        setConfig(next);
        const kept = file && next === own && !Object.keys(changes).length;
        if (kept || (await save(next))) forgetStoredKeys();
      } catch {
        // The host is away. Until it answers, what the page remembers has to do.
        if (fallback.current === DEFAULT_CONFIG) {
          fallback.current = migrateFromLocalStorage();
          setConfig(fallback.current);
        }
        again = setTimeout(load, ASK_AGAIN);
      }
      setIsLoaded(true);
    };
    void load();
    return () => clearTimeout(again);
  }, [save]);

  const updateConfig = useCallback(
    (partial: Partial<TronConfig>) => {
      if (partial.providerConfigs) aiService.saveProviders(partial.providerConfigs);
      setConfig((prev) => {
        const next = { ...prev, ...partial };
        // A user can immediately reload after choosing a theme or a provider.
        persistConfig(
          next,
          !!partial.providerConfigs ||
            partial.configured !== undefined ||
            partial.theme !== undefined,
        );
        // Mirror critical flags to localStorage as fallback for web mode reconnects
        if (partial.configured !== undefined) {
          try {
            memory.set(
              STORAGE_KEYS.CONFIGURED,
              String(partial.configured),
            );
          } catch {
            /* private mode */
          }
        }
        if (partial.tutorialCompleted !== undefined) {
          try {
            memory.set(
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
          {notKept || "Your settings could not be saved."}{" "}
          <button onClick={() => persistConfig(config, true)}>Try again</button>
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
