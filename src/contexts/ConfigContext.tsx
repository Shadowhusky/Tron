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
import { IPC } from "../constants/ipc";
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
const SAVE_AFTER = 300;

/** Only what was changed, for other tabs of the same browser change the same file. Null takes one away. */
const write = async (changed: Partial<TronConfig>) =>
  (await window.electron?.ipcRenderer?.changeConfig?.(Object.fromEntries(Object.entries(changed).map(([name, value]) => [name, value ?? null])))) === true;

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
  const [saveFailed, setSaveFailed] = useState(false);
  const notKept = useNotKept();
  const latest = useRef(DEFAULT_CONFIG);
  /** What was changed here and is not on the disk yet. It goes on top of what the file says. */
  const changes = useRef<Partial<TronConfig>>({});
  /** Nothing is written to a file that has not been read. */
  const isRead = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Reading and writing wait for each other, so what is read has everything that was written before. */
  const turns = useRef<Promise<unknown>>(Promise.resolve());

  const show = useCallback((next: TronConfig) => {
    latest.current = next;
    setConfig(next);
  }, []);

  const save = useCallback(() => {
    clearTimeout(timer.current);
    const turn = turns.current.then(async () => {
      if (!isRead.current) return false;
      const sent = changes.current;
      if (!Object.keys(sent).length) return true;
      const kept = await write(sent).catch(() => false);
      if (kept) changes.current = Object.fromEntries(Object.entries(changes.current).filter(([name, value]) => value !== sent[name as keyof TronConfig]));
      setSaveFailed(!kept);
      return kept;
    });
    turns.current = turn;
    return turn;
  }, []);

  const change = useCallback((what: (now: TronConfig) => Partial<TronConfig>, atOnce = false) => {
    const changed = what(latest.current);
    changes.current = { ...changes.current, ...changed };
    show({ ...latest.current, ...changed });
    if (!isRead.current) return;
    clearTimeout(timer.current);
    if (atOnce) void save();
    else timer.current = setTimeout(save, SAVE_AFTER);
  }, [save, show]);

  // The computer kept trying, and once that is over it has the settings.
  useEffect(() => {
    if (!notKept) void save();
  }, [notKept, save]);

  useEffect(() => {
    const send = () => {
      if (isRead.current && Object.keys(changes.current).length) void write(changes.current).catch(() => {});
    };
    const stop = new AbortController();
    // Phones only tell of the second.
    for (const event of ["beforeunload", "pagehide"]) window.addEventListener(event, send, { signal: stop.signal });
    return () => stop.abort();
  }, []);

  useEffect(() => {
    let again: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const file: TronConfig | null | undefined = await window.electron?.ipcRenderer?.readConfig?.();
      const own: TronConfig = file ? { ...file, hotkeys: withDefaults(file.hotkeys as Partial<HotkeyMap> | undefined) } : migrateFromLocalStorage();
      const next = withStoredKeys(own);
      // What only this page knew. The defaults do not count.
      const lacks = Object.entries(next).filter(([name, value]) => !file || value !== own[name as keyof TronConfig]);
      changes.current = { ...Object.fromEntries(lacks), ...changes.current };
      isRead.current = true;
      const all = { ...next, ...changes.current };
      if (all.ai) aiService.saveConfig(all.ai);
      aiService.saveProviders(all.providerConfigs);
      show(all);
    };
    let remembered = false;
    const load = () => {
      const turn = turns.current.then(read);
      turns.current = turn.catch(() => {});
      return turn
        .then(async () => {
          setIsLoaded(true);
          if (await save()) forgetStoredKeys();
        })
        .catch(() => {
          // The host is away. Until it answers, what the page remembers has to do.
          if (!isRead.current && !remembered) show({ ...migrateFromLocalStorage(), ...changes.current });
          remembered = true;
          setIsLoaded(true);
          again = setTimeout(load, ASK_AGAIN);
        });
    };
    void load();
    // Another tab of this browser has changed something.
    const stop = window.electron?.ipcRenderer?.on?.(IPC.CONFIG_CHANGED, () => {
      clearTimeout(again);
      void load();
    });
    return () => {
      clearTimeout(again);
      stop?.();
    };
  }, [save, show]);

  const updateConfig = useCallback(
    (partial: Partial<TronConfig>) => {
      if (partial.providerConfigs) aiService.saveProviders(partial.providerConfigs);
      // A user can immediately reload after choosing a theme or a provider.
      change(() => partial, !!partial.providerConfigs || partial.configured !== undefined || partial.theme !== undefined);
      // What the page remembers for a host that is away.
      if (partial.configured !== undefined) memory.set(STORAGE_KEYS.CONFIGURED, String(partial.configured));
      if (partial.tutorialCompleted !== undefined) memory.set(STORAGE_KEYS.TUTORIAL_COMPLETED, String(partial.tutorialCompleted));
    },
    [change],
  );

  const updateHotkey = useCallback(
    (action: string, combo: string) => change(({ hotkeys }) => ({ hotkeys: { ...DEFAULT_HOTKEYS, ...hotkeys, [action]: combo } })),
    [change],
  );
  const resetHotkeys = useCallback(() => change(() => ({ hotkeys: { ...DEFAULT_HOTKEYS } })), [change]);

  const updateAIBehavior = useCallback(
    (partial: Partial<AIBehavior>) => change(({ aiBehavior }) => ({ aiBehavior: { ...DEFAULT_AI_BEHAVIOR, ...aiBehavior, ...partial } })),
    [change],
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
          <button onClick={() => void save()}>Try again</button>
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
