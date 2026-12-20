import {motion} from "framer-motion";
import type {ResolvedTheme} from "../../../contexts/ThemeContext";
import { useState, useEffect, useRef, useCallback } from "react";
import type { AIProvider } from "../../../types";
import { aiService, isProviderUsable } from "../../../services/ai";
import { normalizeProvider, providerDraft, providerIssue } from "../../../services/ai/providerSetup";
import {useProviderSetup} from "./useProviderSetup";
import { ProviderSetup } from "./ProviderSetup";
import { useTheme } from "../../../contexts/ThemeContext";
import { getTheme } from "../../../utils/theme";
import { useLayout } from "../../../contexts/LayoutContext";
import { useInvalidateModels } from "../../../hooks/useModels";
import { useConfig, DEFAULT_HOTKEYS } from "../../../contexts/ConfigContext";
import { formatHotkey, eventToCombo } from "../../../hooks/useHotkey";
import { isElectronApp } from "../../../utils/platform";
import {
  Gem,
  Laptop,
  Moon,
  Sun,
  SlidersHorizontal,
  Save,
  Check,
  Terminal,
  Bot,
  Keyboard,
  RotateCcw,
  Cpu,
  Palette,
  Monitor,
  Sparkles,
  Globe,
  Trash2,
  Plus,
  Wifi,
  RefreshCw,
  Copy,
  ExternalLink,
  Download,
  HardDrive,
} from "lucide-react";
import Modal from "../../../components/ui/Modal";
const HOTKEY_LABELS: Record<string, string> = {
  newTab: "New Tab",
  closeTab: "Close Tab",
  splitHorizontal: "Split Horizontal",
  splitVertical: "Split Vertical",
  splitWith: "Split With… (SSH / Remote / Local)",
  commandPalette: "Command Palette",
  focusPaneLeft: "Focus Pane Left",
  focusPaneRight: "Focus Pane Right",
  focusPaneUp: "Focus Pane Up",
  focusPaneDown: "Focus Pane Down",
  maximizePane: "Maximize / Restore Pane",
  openSettings: "Open Settings",
  toggleOverlay: "Toggle Agent Panel",
  stopAgent: "Stop Agent",
  clearTerminal: "Clear Terminal",
  clearAgent: "Clear Agent Panel",
  modeCommand: "Command Mode",
  modeAdvice: "Advice Mode",
  modeAgent: "Agent Mode",
  modeAuto: "Auto Mode",
  cycleMode: "Cycle Mode",
  forceAgent: "Force Agent (in input)",
  forceCommand: "Force Command (in input)",
  switchTab1: "Switch to Tab 1",
  switchTab2: "Switch to Tab 2",
  switchTab3: "Switch to Tab 3",
  switchTab4: "Switch to Tab 4",
  switchTab5: "Switch to Tab 5",
  switchTab6: "Switch to Tab 6",
  switchTab7: "Switch to Tab 7",
  switchTab8: "Switch to Tab 8",
  switchTab9: "Switch to Tab 9",
  switchTabLast: "Switch to Last Tab",
  tabSearch: "Tab Search Palette",
  tabWheel: "Tab Wheel (hold to show)",
  togglePanelInput: "Toggle Input Box",
  togglePanelHints: "Toggle Hints Bar",
  togglePanelFooter: "Toggle Footer Bar",
  togglePanelChrome: "Hide / Show All Bottom Bars",
  jumpPrevCommand: "Jump to Previous Command",
  jumpNextCommand: "Jump to Next Command",
};

const NAV_SECTIONS_BASE = [
  { id: "ai", label: "AI providers", icon: Cpu },
  { id: "ai-features", label: "AI Features", icon: Sparkles },
  { id: "view", label: "View Mode", icon: Monitor },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "web-server", label: "Web Server", icon: Wifi },
  { id: "updates", label: "Updates", icon: Download },
  { id: "ssh", label: "SSH", icon: Globe },
  { id: "remote", label: "Remote Servers", icon: Monitor },
  { id: "storage", label: "Storage", icon: HardDrive },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard },
] as const;

// Web Server + Updates are Electron-only (window.electron exists in web mode via WS bridge shim)
const ELECTRON_ONLY_SECTIONS = new Set(["web-server", "updates"]);
const NAV_SECTIONS = isElectronApp()
  ? NAV_SECTIONS_BASE
  : NAV_SECTIONS_BASE.filter((s) => !ELECTRON_ONLY_SECTIONS.has(s.id));

/** Browsers need an explicit, user-initiated grant (Electron allows by default). */
function BrowserNotificationPermission() {
  const [permission, setPermission] = useState(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );
  if (isElectronApp() || permission !== "default") return null;
  return (
    <button
      type="button"
      onClick={() => Notification.requestPermission().then(setPermission)}
      className="mt-1 text-[11px] text-blue-500 hover:underline"
    >
      Allow notifications in this browser
    </button>
  );
}

// --- SSH Profiles Sub-component ---
function SSHProfilesSection({ cardClass, t, resolvedTheme }: {
  cardClass: string;
  t: any;
  resolvedTheme: string;
}) {
  const [profiles, setProfiles] = useState<any[]>([]);
  const refreshProfiles = useCallback(() => {
    const ipc = window.electron?.ipcRenderer;
    if (ipc?.readSSHProfiles) {
      ipc.readSSHProfiles().then(setProfiles).catch(() => { });
    }
  }, []);
  useEffect(() => {
    refreshProfiles();
    // Refresh when SSH modal closes (new profile may have been created)
    window.addEventListener("focus", refreshProfiles);
    window.addEventListener("tron:ssh-profiles-changed", refreshProfiles);
    return () => {
      window.removeEventListener("focus", refreshProfiles);
      window.removeEventListener("tron:ssh-profiles-changed", refreshProfiles);
    };
  }, [refreshProfiles]);
  const deleteProfile = async (id: string) => {
    const updated = profiles.filter((p: any) => p.id !== id);
    const ipc = window.electron?.ipcRenderer;
    if (ipc?.writeSSHProfiles) {
      await ipc.writeSSHProfiles(updated);
    }
    setProfiles(updated);
  };
  const toggleCredentials = async (id: string) => {
    const updated = profiles.map((p: any) =>
      p.id === id ? { ...p, saveCredentials: !p.saveCredentials, ...(!p.saveCredentials ? {} : { savedPassword: undefined, savedPassphrase: undefined }) } : p,
    );
    const ipc = window.electron?.ipcRenderer;
    if (ipc?.writeSSHProfiles) {
      await ipc.writeSSHProfiles(updated);
    }
    setProfiles(updated);
  };
  const openSSHModal = () => {
    window.dispatchEvent(new CustomEvent("tron:open-ssh-modal"));
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}>
          <Globe className="w-3.5 h-3.5" />
          SSH Profiles
        </h3>
        <button
          onClick={openSSHModal}
          className={`flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border transition-colors ${t.border} ${t.textMuted} ${t.surfaceHover}`}
          title="New SSH Connection"
        >
          <Plus className="w-3 h-3" />
          Connect server
        </button>
      </div>
      {profiles.length === 0 ? (
        <div className={`${cardClass} text-center py-4`}>
          <p className={`text-xs ${t.textMuted}`}>No saved SSH profiles</p>
          <p className={`text-[11px] ${t.textFaint} mt-1`}>
            Add a new connection to get started
          </p>
        </div>
      ) : (
        <div className={`${cardClass} divide-y ${resolvedTheme === "light" ? "divide-gray-100" : "divide-white/5"}`}>
          {profiles.map((p: any) => (
            <div key={p.id} className="flex items-center justify-between py-2 first:pt-0 last:pb-0">
              <div className="flex-1 min-w-0">
                <div className={`text-xs font-medium truncate ${t.text}`}>{p.name || `${p.username}@${p.host}`}</div>
                <div className={`text-[11px] font-mono ${t.textFaint}`}>{p.username}@{p.host}:{p.port || 22} ({p.authMethod})</div>
              </div>
              <div className="flex items-center gap-1.5 ml-2">
                <button
                  onClick={() => toggleCredentials(p.id)}
                  className={`text-[11px] px-2 py-0.5 rounded border transition-colors ${p.saveCredentials
                      ? "border-green-500/50 text-green-400 bg-green-500/10"
                      : `${t.border} ${t.textMuted} ${t.surfaceHover}`
                    }`}
                  title={p.saveCredentials ? "Credentials saved" : "Credentials not saved"}
                >
                  {p.saveCredentials ? "Creds saved" : "No creds"}
                </button>
                <button
                  onClick={() => deleteProfile(p.id)}
                  className={`p-1 rounded transition-colors ${t.surfaceHover} text-red-400 hover:text-red-300`}
                  title="Delete profile"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Remote Servers Sub-component ---
function RemoteServersSection({ cardClass, t, resolvedTheme }: {
  cardClass: string;
  t: any;
  resolvedTheme: string;
}) {
  const [profiles, setProfiles] = useState<any[]>([]);
  const refreshProfiles = useCallback(() => {
    const ipc = window.electron?.ipcRenderer;
    if ((ipc as any)?.readRemoteProfiles) {
      (ipc as any).readRemoteProfiles().then(setProfiles).catch(() => { });
    } else {
      ipc?.invoke("remote.profiles.read").then(setProfiles).catch(() => { });
    }
  }, []);
  useEffect(() => {
    refreshProfiles();
    window.addEventListener("focus", refreshProfiles);
    window.addEventListener("tron:remote-profiles-changed", refreshProfiles);
    return () => {
      window.removeEventListener("focus", refreshProfiles);
      window.removeEventListener("tron:remote-profiles-changed", refreshProfiles);
    };
  }, [refreshProfiles]);
  const openRemoteModal = () => {
    window.dispatchEvent(new CustomEvent("tron:open-remote-modal"));
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}>
          <Monitor className="w-3.5 h-3.5" />
          Remote Servers
        </h3>
        <button
          onClick={openRemoteModal}
          className={`flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border transition-colors ${t.border} ${t.textMuted} ${t.surfaceHover}`}
          title="New Remote Connection"
        >
          <Plus className="w-3 h-3" />
          Connect server
        </button>
      </div>
      {profiles.length === 0 ? (
        <div className={`${cardClass} text-center py-4`}>
          <p className={`text-xs ${t.textMuted}`}>No saved remote servers</p>
          <p className={`text-[11px] ${t.textFaint} mt-1`}>
            Add a remote Tron server to get started
          </p>
        </div>
      ) : (
        <div className={`${cardClass} divide-y ${resolvedTheme === "light" ? "divide-gray-100" : "divide-white/5"}`}>
          {profiles.map((p: any) => (
            <div key={p.id} className="flex items-center justify-between py-2 first:pt-0 last:pb-0">
              <div className="flex-1 min-w-0">
                <div className={`text-xs font-medium truncate ${t.text}`}>{p.name || "Unnamed"}</div>
                <div className={`text-[11px] font-mono ${t.textFaint}`}>{p.url}</div>
              </div>
              <div className="flex items-center gap-1.5 ml-2">
                <button
                  onClick={() => window.dispatchEvent(new CustomEvent("tron:open-remote-modal",{detail:{id:p.id}}))}
                  className="text-xs p-2 rounded hover:bg-white/5"
                  style={{color:"var(--mint)"}}
                >Open connection
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Storage Sub-component (Web mode only) ---
function StorageSection({ cardClass, t, resolvedTheme }: {
  cardClass: string;
  t: any;
  resolvedTheme: string;
}) {
  const [stats, setStats] = useState<{ fileCount: number; totalBytes: number }>({ fileCount: 0, totalBytes: 0 });
  const [loading, setLoading] = useState(true);
  const [showConfirm, setShowConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);

  const refreshStats = useCallback(() => {
    const ipc = window.electron?.ipcRenderer;
    if (ipc?.getPersistedHistoryStats) {
      setLoading(true);
      ipc.getPersistedHistoryStats().then((s) => {
        setStats(s);
        setLoading(false);
      }).catch(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refreshStats(); }, [refreshStats]);

  const handleClearAll = async () => {
    setClearing(true);
    const ipc = window.electron?.ipcRenderer;
    if (ipc?.clearAllPersistedHistory) {
      await ipc.clearAllPersistedHistory().catch(() => {});
    }
    setClearing(false);
    setShowConfirm(false);
    refreshStats();
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="space-y-3">
      <h3 className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}>
        <HardDrive className="w-3.5 h-3.5" />
        Terminal History
      </h3>

      <div className={cardClass}>
        <div className="flex items-center justify-between">
          <div>
            <p className={`text-xs ${t.text}`}>
              {loading ? "Loading..." : stats.fileCount === 0
                ? "No saved sessions"
                : `${stats.fileCount} saved session${stats.fileCount !== 1 ? "s" : ""} (${formatSize(stats.totalBytes)})`}
            </p>
            <p className={`text-[11px] ${t.textFaint} mt-0.5`}>
              Terminal history files persisted to disk
            </p>
          </div>
          {stats.fileCount > 0 && (
            <button
              onClick={() => setShowConfirm(true)}
              className="flex items-center gap-1 text-[11px] px-2 py-1 rounded border transition-colors border-red-500/30 text-red-400 hover:bg-red-500/10"
            >
              <Trash2 className="w-3 h-3" />
              Clear All
            </button>
          )}
        </div>
      </div>

      <Modal
        show={showConfirm}
        resolvedTheme={resolvedTheme as ResolvedTheme}
        onClose={() => setShowConfirm(false)}
        title="Clear Saved Sessions?"
        description="This will permanently delete all saved terminal history files. Active sessions are not affected."
        maxWidth="max-w-sm"
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setShowConfirm(false) },
          { label: clearing ? "Clearing..." : "Clear All", type: "danger", onClick: handleClearAll },
        ]}
      />

    </div>
  );
}

// --- Web Server Sub-component (Electron only) ---
function WebServerSection({ cardClass, t, resolvedTheme }: {
  cardClass: string;
  t: any;
  resolvedTheme: string;
}) {
  const { config: tronConfig, updateConfig } = useConfig();
  const wsConfig = tronConfig.webServer ?? { enabled: true, port: 3888, expose: true };

  const [status, setStatus] = useState<{ running: boolean; port: number | null; expose: boolean; localIPs: string[]; error: string | null }>({ running: false, port: null, expose: true, localIPs: [], error: null });
  const [portInput, setPortInput] = useState(String(wsConfig.port));
  const [portWarning, setPortWarning] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [restartStep, setRestartStep] = useState("");
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [showKillConfirm, setShowKillConfirm] = useState(false);
  const portCheckTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const ipc = window.electron?.ipcRenderer;

  // Poll server status
  useEffect(() => {
    const poll = () => {
      ipc?.getWebServerStatus?.().then(setStatus).catch(() => {});
    };
    poll();
    const id = setInterval(poll, 3000);
    return () => clearInterval(id);
  }, [ipc]);

  // Debounced port-in-use check
  useEffect(() => {
    clearTimeout(portCheckTimer.current);
    const port = Number(portInput);
    if (!port || port < 1 || port > 65535) {
      setPortWarning("Invalid port number");
      return;
    }
    setPortWarning("");
    portCheckTimer.current = setTimeout(() => {
      if (status.running && status.port === port) return;
      ipc?.checkPort?.(port).then((res) => {
        if (!res.available) setPortWarning(`Port ${port} is in use`);
      }).catch(() => {});
    }, 500);
  }, [portInput, ipc, status.running, status.port]);

  const handleToggle = async () => {
    const next = !wsConfig.enabled;
    updateConfig({ webServer: { ...wsConfig, enabled: next } });
    if (next) {
      await ipc?.startWebServer?.(wsConfig.port, wsConfig.expose);
    } else {
      await ipc?.stopWebServer?.();
    }
    ipc?.getWebServerStatus?.().then(setStatus).catch(() => {});
  };

  const handleExposeToggle = async () => {
    const next = !wsConfig.expose;
    updateConfig({ webServer: { ...wsConfig, expose: next } });
    // Restart required to rebind
    if (status.running) {
      setRestarting(true);
      setRestartStep("Stopping server...");
      await ipc?.stopWebServer?.();
      setRestartStep("Waiting for port to free up...");
      await new Promise(r => setTimeout(r, 300));
      setRestartStep("Starting server...");
      let result = await ipc?.startWebServer?.(wsConfig.port, next);
      if (result && !result.success && result.error?.includes("already in use")) {
        setRestartStep("Port still in use, retrying...");
        await ipc?.invoke?.("webServer.killPort", wsConfig.port);
        await new Promise(r => setTimeout(r, 500));
        result = await ipc?.startWebServer?.(wsConfig.port, next);
      }
      await ipc?.getWebServerStatus?.().then(setStatus).catch(() => {});
      setRestartStep("");
      setRestarting(false);
    }
  };

  const handlePortBlur = () => {
    const port = Number(portInput);
    if (port >= 1 && port <= 65535 && port !== wsConfig.port) {
      updateConfig({ webServer: { ...wsConfig, port } });
    }
  };

  const handleRestart = async () => {
    setRestarting(true);
    setRestartStep("Stopping server...");
    const port = Number(portInput) || wsConfig.port;
    await ipc?.stopWebServer?.();
    updateConfig({ webServer: { ...wsConfig, port, enabled: true } });
    setRestartStep("Waiting for port to free up...");
    await new Promise(r => setTimeout(r, 300));
    setRestartStep("Starting server...");
    let result = await ipc?.startWebServer?.(port, wsConfig.expose);
    // If port still in use (old process lingering or external), kill and retry
    if (result && !result.success && result.error?.includes("already in use")) {
      setRestartStep("Port still in use, retrying...");
      await ipc?.invoke?.("webServer.killPort", port);
      await new Promise(r => setTimeout(r, 500));
      result = await ipc?.startWebServer?.(port, wsConfig.expose);
    }
    await ipc?.getWebServerStatus?.().then(setStatus).catch(() => {});
    setRestartStep("");
    setRestarting(false);
  };

  const handleKillAndRestart = async () => {
    setShowKillConfirm(false);
    setRestarting(true);
    const port = Number(portInput) || wsConfig.port;
    await ipc?.invoke?.("webServer.killPort", port);
    // Wait a moment for the port to free up
    await new Promise(r => setTimeout(r, 500));
    await ipc?.startWebServer?.(port, wsConfig.expose);
    await ipc?.getWebServerStatus?.().then(setStatus).catch(() => {});
    setRestarting(false);
  };

  const displayPort = status.port || wsConfig.port;
  const primaryIP = status.localIPs[0] || "127.0.0.1";

  const handleCopy = (url: string) => {
    navigator.clipboard.writeText(url).then(() => {
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 2000);
    }).catch(() => {});
  };

  const handleOpen = (url: string) => {
    ipc?.openExternal?.(url);
  };

  return (
    <div className="space-y-3">
      <h3 className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}>
        <Wifi className="w-3.5 h-3.5" />
        Web Server
      </h3>

      {/* Enable toggle */}
      <div className={cardClass}>
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-0.5">
            <span className={`text-xs font-medium ${t.text}`}>Enable Web Server</span>
            <span className={`text-[11px] ${t.textFaint}`}>
              Access your terminal from any browser on the network
            </span>
          </div>
          <button
            role="switch"
            aria-checked={wsConfig.enabled}
            onClick={handleToggle}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${wsConfig.enabled
              ? "bg-blue-500"
              : resolvedTheme === "light"
                ? "bg-gray-300"
                : "bg-white/15"
              }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${wsConfig.enabled ? "translate-x-[18px]" : "translate-x-[3px]"}`}
            />
          </button>
        </div>
      </div>

      {/* Expose to network toggle */}
      <div className={cardClass}>
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-0.5">
            <span className={`text-xs font-medium ${t.text}`}>Expose to Network</span>
            <span className={`text-[11px] ${t.textFaint}`}>
              {wsConfig.expose
                ? "Accessible from other devices on your local network"
                : "Only accessible from this computer (localhost)"}
            </span>
          </div>
          <button
            role="switch"
            aria-checked={wsConfig.expose}
            onClick={handleExposeToggle}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${wsConfig.expose
              ? "bg-blue-500"
              : resolvedTheme === "light"
                ? "bg-gray-300"
                : "bg-white/15"
              }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${wsConfig.expose ? "translate-x-[18px]" : "translate-x-[3px]"}`}
            />
          </button>
        </div>
      </div>

      {/* Status */}
      <div className={cardClass}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${status.running ? "bg-green-400" : "bg-red-400"}`} />
            <span className={`text-xs ${t.text}`}>
              {status.running ? `Running on port ${status.port}` : "Stopped"}
            </span>
          </div>
          {wsConfig.enabled && (
            <button
              onClick={handleRestart}
              disabled={restarting}
              className={`flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border transition-colors ${t.border} ${t.textMuted} ${t.surfaceHover} ${restarting ? "opacity-50" : ""}`}
              title="Restart server"
            >
              <RefreshCw className={`w-3 h-3 ${restarting ? "animate-spin" : ""}`} />
              {restarting ? "Restarting..." : "Restart"}
            </button>
          )}
        </div>
        {restarting && restartStep && (
          <p className={`text-[11px] ${t.textFaint} mt-1.5 animate-pulse`}>{restartStep}</p>
        )}
        {!restarting && !status.running && status.error && (
          <p className="text-[11px] text-red-400 mt-1.5">{status.error}</p>
        )}
      </div>

      {/* IP Address (read-only, only when exposed) + Port (editable) */}
      <div className={cardClass}>
        <div className="flex items-center gap-4">
          {wsConfig.expose && (
            <div className="flex-1">
              <label className={`text-xs font-medium mb-1.5 block ${t.textMuted}`}>IP Address</label>
              <div className={`px-2 py-1 text-xs font-mono rounded border ${t.border} ${resolvedTheme === "light" ? "bg-gray-50 text-gray-500" : resolvedTheme === "modern" ? "bg-white/[0.04] text-gray-300" : "bg-white/3 text-gray-400"}`}>
                {status.localIPs.length > 0 ? primaryIP : "—"}
              </div>
            </div>
          )}
          <div className={wsConfig.expose ? "" : "flex-1"}>
            <label className={`text-xs font-medium mb-1.5 block ${t.textMuted}`}>Port</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={65535}
                value={portInput}
                onChange={(e) => setPortInput(e.target.value)}
                onBlur={handlePortBlur}
                className={`w-20 px-2 py-1 text-xs font-mono rounded border ${t.border} ${t.surface} ${t.text} outline-none focus:border-blue-500`}
              />
            </div>
          </div>
        </div>
        {portWarning && (
          <span className="text-[11px] text-amber-400 mt-1.5 block">{portWarning}</span>
        )}
        {wsConfig.expose && status.localIPs.length > 1 && (
          <p className={`text-[11px] ${t.textFaint} mt-1.5`}>
            Also available on: {status.localIPs.slice(1).join(", ")}
          </p>
        )}
        {status.running && status.port !== null && Number(portInput) !== status.port ? (
          <p className="text-[10px] text-red-400 mt-1.5">
            Port changed — restart to apply
          </p>
        ) : (
          <p className={`text-[11px] ${t.textFaint} mt-1`}>
            Restart required after changing port
          </p>
        )}
      </div>

      {/* Access URLs */}
      {status.running && (
        <div className={cardClass}>
          <label className={`text-xs font-medium mb-2 block ${t.textMuted}`}>Access URLs</label>
          <div className="space-y-1.5">
            {[`http://localhost:${displayPort}`, ...(wsConfig.expose ? status.localIPs.map((ip) => `http://${ip}:${displayPort}`) : [])].map((url) => (
              <div key={url} className="flex items-center gap-1.5">
                <code className={`text-xs px-2 py-1 rounded ${resolvedTheme === "light" ? "bg-gray-100 text-gray-800" : "bg-white/5 text-gray-300"} flex-1 truncate`}>
                  {url}
                </code>
                <button
                  onClick={() => handleCopy(url)}
                  className={`p-1 rounded border transition-colors ${t.border} ${t.textMuted} ${t.surfaceHover}`}
                  title="Copy URL"
                >
                  {copiedUrl === url ? <Check className="w-3 h-3 text-green-400" /> : <Copy className="w-3 h-3" />}
                </button>
                <button
                  onClick={() => handleOpen(url)}
                  className={`p-1 rounded border transition-colors ${t.border} ${t.textMuted} ${t.surfaceHover}`}
                  title="Open in browser"
                >
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          <p className={`text-[11px] ${t.textFaint} mt-2 leading-relaxed`}>
            {wsConfig.expose
              ? "Use the IP address to access from other devices on your local network. For remote access, use Tailscale or a reverse proxy to securely expose this address."
              : "Server is only accessible from this computer. Enable \"Expose to Network\" to access from other devices."}
          </p>
        </div>
      )}

      <Modal
        show={showKillConfirm}
        resolvedTheme={resolvedTheme as ResolvedTheme}
        onClose={() => setShowKillConfirm(false)}
        title="Port In Use"
        description={`Port ${portInput} is already in use by another process. Kill that process and start the server?`}
        maxWidth="max-w-sm"
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setShowKillConfirm(false) },
          { label: "Kill & Restart", type: "danger", onClick: handleKillAndRestart },
        ]}
      />
    </div>
  );
}

// --- Updates Sub-component (Electron only) ---
function UpdatesSection({ cardClass, t, resolvedTheme }: {
  cardClass: string;
  t: any;
  resolvedTheme: string;
}) {
  const { config: tronConfig, updateConfig } = useConfig();
  const autoUpdate = tronConfig.autoUpdate !== false;

  const [appVersion, setAppVersion] = useState("");
  const [status, setStatus] = useState<string>("idle");
  const [updateInfo, setUpdateInfo] = useState<{ version: string; releaseNotes?: string } | null>(null);
  const [progress, setProgress] = useState<{ percent: number; bytesPerSecond: number; transferred: number; total: number } | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const ipc = window.electron?.ipcRenderer;

  // Fetch version + current status on mount
  useEffect(() => {
    ipc?.getAppVersion?.().then(setAppVersion).catch(() => {});
    ipc?.getUpdateStatus?.().then((s) => {
      setStatus(s.status);
      setUpdateInfo(s.updateInfo);
      setProgress(s.downloadProgress);
      setLastError(s.lastError);
    }).catch(() => {});
  }, [ipc]);

  // Listen for status + progress events
  useEffect(() => {
    if (!ipc?.on) return;
    const cleanupStatus = ipc.on("updater.status", (data: any) => {
      setStatus(data.status);
      setChecking(false);
      if (data.updateInfo) setUpdateInfo(data.updateInfo);
      if (data.downloadProgress) setProgress(data.downloadProgress);
      if (data.lastError) setLastError(data.lastError);
      if (data.status === "not-available" || data.status === "error") {
        setChecking(false);
      }
    });
    const cleanupProgress = ipc.on("updater.downloadProgress", (data: any) => {
      setProgress(data);
    });
    return () => {
      cleanupStatus?.();
      cleanupProgress?.();
    };
  }, [ipc]);

  const handleCheck = () => {
    setChecking(true);
    setLastError(null);
    window.dispatchEvent(new Event("tron:manual-update-check"));
    ipc?.checkForUpdates?.().catch(() => setChecking(false));
  };

  const handleDownload = () => {
    ipc?.downloadUpdate?.().catch(() => {});
  };

  const handleQuitAndInstall = () => {
    // Flip to "installing" optimistically so the UI gives feedback before
    // the main process echoes the status back over IPC.
    setStatus("installing");
    ipc?.quitAndInstall?.().catch(() => {});
  };

  const handleToggleAutoUpdate = () => {
    updateConfig({ autoUpdate: !autoUpdate });
  };

  const statusText = () => {
    switch (status) {
      case "checking": return "Checking for updates...";
      case "available": return `Update available (v${updateInfo?.version})`;
      case "downloading": return `Downloading... ${Math.round(progress?.percent ?? 0)}%`;
      case "downloaded": return `v${updateInfo?.version} ready to install`;
      case "installing": return "Installing update...";
      case "not-available": return "You're up to date";
      case "error": return "Update check failed";
      default: return "";
    }
  };

  return (
    <div className="space-y-3">
      <h3 className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}>
        <Download className="w-3.5 h-3.5" />
        Updates
      </h3>

      {/* Current version */}
      <div className={cardClass}>
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-0.5">
            <span className={`text-xs font-medium ${t.text}`}>Current Version</span>
            <span className={`text-[11px] ${t.textFaint}`}>
              {appVersion ? `v${appVersion}` : "Loading..."}
            </span>
          </div>
          <button
            onClick={handleCheck}
            disabled={checking || status === "downloading"}
            className={`flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border transition-colors ${t.border} ${t.textMuted} ${t.surfaceHover} ${(checking || status === "downloading") ? "opacity-50" : ""}`}
          >
            <RefreshCw className={`w-3 h-3 ${checking ? "animate-spin" : ""}`} />
            {checking ? "Checking..." : "Check for Updates"}
          </button>
        </div>
      </div>

      {/* Auto-update toggle */}
      <div className={cardClass}>
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-0.5">
            <span className={`text-xs font-medium ${t.text}`}>Auto-download Updates</span>
            <span className={`text-[11px] ${t.textFaint}`}>
              Automatically download updates when available
            </span>
          </div>
          <button
            role="switch"
            aria-checked={autoUpdate}
            onClick={handleToggleAutoUpdate}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${autoUpdate
              ? "bg-blue-500"
              : resolvedTheme === "light"
                ? "bg-gray-300"
                : "bg-white/15"
              }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${autoUpdate ? "translate-x-[18px]" : "translate-x-[3px]"}`}
            />
          </button>
        </div>
      </div>

      {/* Status */}
      {status !== "idle" && (
        <div className={cardClass}>
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${
              status === "downloaded" ? "bg-green-400" :
              status === "installing" ? "bg-yellow-400 animate-pulse" :
              status === "available" || status === "downloading" ? "bg-blue-400" :
              status === "error" ? "bg-red-400" :
              status === "not-available" ? "bg-green-400" :
              "bg-yellow-400"
            }`} />
            <span className={`text-xs ${t.text}`}>{statusText()}</span>
          </div>

          {/* Progress bar */}
          {status === "downloading" && progress && (
            <div className="mt-2">
              <div className={`w-full h-1.5 rounded-full ${resolvedTheme === "light" ? "bg-gray-200" : "bg-white/10"}`}>
                <div
                  className="h-full rounded-full bg-blue-500 transition-all duration-300"
                  style={{ width: `${Math.min(progress.percent, 100)}%` }}
                />
              </div>
              <p className={`text-[11px] ${t.textFaint} mt-1`}>
                {(progress.transferred / 1024 / 1024).toFixed(1)} / {(progress.total / 1024 / 1024).toFixed(1)} MB
              </p>
            </div>
          )}

          {/* Action buttons */}
          {status === "available" && !autoUpdate && (
            <button
              onClick={handleDownload}
              className="mt-2 flex items-center gap-1 text-[11px] px-3 py-1 rounded border border-blue-500/30 bg-blue-500/10 text-blue-400 hover:bg-blue-500/20 transition-colors"
            >
              <Download className="w-3 h-3" />
              Download Update
            </button>
          )}

          {status === "downloaded" && (
            <button
              onClick={handleQuitAndInstall}
              className="mt-2 flex items-center gap-1 text-[11px] px-3 py-1 rounded border border-green-500/30 bg-green-500/10 text-green-400 hover:bg-green-500/20 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              Relaunch to Update
            </button>
          )}

          {/* Error */}
          {status === "error" && lastError && (
            <p className="text-[11px] text-red-400 mt-1.5">{lastError}</p>
          )}
        </div>
      )}
    </div>
  );
}

const SettingsPane = () => {
  const { theme, resolvedTheme, setTheme, viewMode, setViewMode } = useTheme();
  const { sessions, updateSessionConfig, pendingSettingsSection, clearPendingSettingsSection } = useLayout();
  const { config: appConfig, hotkeys, updateHotkey, resetHotkeys, aiBehavior, updateAIBehavior, updateConfig: updateAppConfig } = useConfig();
  const t = getTheme(resolvedTheme);
  const setup = useProviderSetup();
  const config = setup.draft;
  const setConfig = setup.change;
  const invalidateModels = useInvalidateModels();
  const [confirm,setConfirm] = useState<"clear"|"apply"|null>(null);
  // Hotkey recording state
  const [recordingAction, setRecordingAction] = useState<string | null>(null);

  // Sidebar active section tracking (page-based — each section is a page)
  const [activeSection, setActiveSection] = useState<string>("ai");

  // Navigate to a specific section when requested externally (e.g. model click → AI page)
  useEffect(() => {
    if (pendingSettingsSection) {
      setActiveSection(pendingSettingsSection);
      clearPendingSettingsSection();
    }
  }, [pendingSettingsSection, clearPendingSettingsSection]);

  // Listen for keydown when recording a hotkey
  useEffect(() => {
    if (!recordingAction) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // Escape cancels recording without saving
      if (e.key === "Escape") {
        setRecordingAction(null);
        return;
      }
      const combo = eventToCombo(e);
      if (!combo) return; // modifier-only press
      updateHotkey(recordingAction, combo);
      setRecordingAction(null);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [recordingAction, updateHotkey]);

  const commit = (action: "save" | "clear" | "apply") => {
    setConfirm(null);
    const issue = providerIssue(config);
    if (action !== "clear" && issue) {
      setup.setStatus({kind:"error",message:issue});
      return;
    }
    const previous = aiService.getConfig();
    const providerConfigs = {...appConfig.providerConfigs};
    let next = normalizeProvider(config);
    const {provider,model,apiKey,baseUrl,cliMode} = next;
    if(action === "clear"){
      delete providerConfigs[provider];
      const fallback = Object.keys(providerConfigs).find(k=>providerConfigs[k]?.model && isProviderUsable(k,providerConfigs[k])) as AIProvider | undefined;
      next = previous.provider !== provider ? previous : providerDraft(previous,fallback ?? "ollama",providerConfigs);
    } else {
      providerConfigs[provider]={model,apiKey,baseUrl,cliMode};
    }
    aiService.saveConfig(next);
    updateAppConfig({ai:next,providerConfigs});
    sessions.forEach((session,id)=>{
      if (/^(settings|ssh-connect|browser-|editor-|pixel-agents)/.test(id))return;
      const current = session.aiConfig;
      const followsDefault = !current || (current.provider===previous.provider && current.model===previous.model);
      if(action==="apply" || followsDefault || (action==="clear" && current?.provider===provider)){
        updateSessionConfig(id,next);
      } else if(action!=="clear"){
        updateSessionConfig(id,{
          contextWindow:next.contextWindow,maxAgentSteps:next.maxAgentSteps,favoritedModels:next.favoritedModels,
          ...(current?.provider===provider ? {apiKey,baseUrl,cliMode} : {})
        });
      }
    });
    invalidateModels();
    setup.reset(next);
    setup.setStatus({kind:"saved",message:action==="clear"?"Provider removed.":action==="apply"?"Applied to all terminal sessions.":"Saved as the default for new terminals."});
  };

  const cardClass = `p-3 rounded-xl ${t.surface} ${t.glass}`;

  return (
    <div data-testid="settings-pane" className={`w-full h-full flex ${t.appBg}`}>
      {/* Sidebar — icon-only on narrow screens, full labels on wider */}
      <nav
        className={`shrink-0 w-10 sm:w-40 flex flex-col border-r pt-4 pb-4 gap-1 px-1 sm:px-2 ${resolvedTheme === "light"
          ? "bg-gray-50/80 border-gray-200"
          : resolvedTheme === "modern"
            ? "bg-white/[0.04] backdrop-blur-xl backdrop-saturate-150 border-white/[0.08]"
            : "bg-[#0a0a0a] border-white/5"
          }`}
      >
        <div className={`px-1 sm:px-2 pb-3 mb-1 border-b ${t.borderSubtle}`}>
          <h1 className={`text-sm font-medium tracking-tight ${t.text} hidden sm:block`}>Settings</h1>
          <SlidersHorizontal className={`w-4 h-4 mx-auto ${t.text} sm:hidden`} />
        </div>
        {NAV_SECTIONS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            data-testid={`settings-nav-${id}`}
            aria-current={activeSection===id?"page":undefined} onClick={() => setActiveSection(id)}
            title={label}
            className={`flex items-center justify-center sm:justify-start gap-2 px-1 sm:px-2 py-1.5 rounded-lg text-xs transition-colors text-left ${activeSection === id
              ? resolvedTheme === "light"
                ? "bg-blue-50 text-blue-600"
                : "bg-blue-500/10 text-blue-300"
              : `${t.textMuted} ${t.surfaceHover}`
              }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">{label}</span>
          </button>
        ))}

      </nav>
      <div className="settings-scroll" key={activeSection}>
        <div className="settings-page">
          <h2>{NAV_SECTIONS.find(section=>section.id===activeSection)?.label}</h2>
          {activeSection==="ai" && (
            <div className="space-y-3">
              <section className="connection-card">
                <ProviderSetup key={config.provider} setup={setup}/>
                <footer className="setup-actions">
                  {appConfig.providerConfigs?.[config.provider] && <button onClick={()=>setConfirm("clear")} title="Remove saved provider" aria-label="Remove saved provider"><Trash2 size={15}/></button>}
                  <button data-testid="provider-reset" disabled={!setup.dirty} onClick={()=>setup.reset()}>Reset</button>
                  <button className="all-terminals" disabled={setup.status.kind==="testing" || !!providerIssue(config)} onClick={()=>setConfirm("apply")}>Apply to all</button>
                  <button className="primary" data-testid="save-provider" disabled={setup.status.kind==="testing" || !!providerIssue(config)} onClick={()=>commit("save")}><Save size={14}/> Save provider</button>
                </footer>
              </section>
                {/* Context Window Setting */}
                <div className={`${cardClass} flex flex-col gap-2`}>
                  <div className="flex items-center justify-between">
                    <label
                      className={`text-xs font-medium flex items-center gap-1.5 ${t.textMuted}`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Context Window
                    </label>
                    <div className={`text-[11px] ${t.textFaint}`}>
                      Max tokens sent to AI
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <input
                      data-testid="context-window-slider"
                      type="range"
                      min="1000"
                      max="128000"
                      step="1000"
                      value={config.contextWindow || 16000}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          contextWindow: Number(e.target.value),
                        })
                      }
                      className={`flex-1 accent-blue-500 h-1 rounded-lg appearance-none cursor-pointer ${resolvedTheme === "light" ? "bg-gray-200" : "bg-white/10"
                        }`}
                    />
                    <span
                      className={`text-xs font-mono min-w-12 text-right ${t.accent}`}
                    >
                      {((config.contextWindow || 16000) / 1000).toFixed(0)}k
                    </span>
                  </div>
                </div>

                {/* Max Agent Steps Setting */}
                <div className={`${cardClass} flex flex-col gap-2`}>
                  <div className="flex items-center justify-between">
                    <label
                      className={`text-xs font-medium flex items-center gap-1.5 ${t.textMuted}`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Max Agent Steps
                    </label>
                    <div className={`text-[11px] ${t.textFaint}`}>
                      Loop iterations before stopping
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <input
                      data-testid="max-steps-slider"
                      type="range"
                      min="10"
                      max="200"
                      step="10"
                      value={config.maxAgentSteps || 100}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          maxAgentSteps: Number(e.target.value),
                        })
                      }
                      className={`flex-1 accent-blue-500 h-1 rounded-lg appearance-none cursor-pointer ${resolvedTheme === "light" ? "bg-gray-200" : "bg-white/10"
                        }`}
                    />
                    <span
                      className={`text-xs font-mono min-w-12 text-right ${t.accent}`}
                    >
                      {config.maxAgentSteps || 100}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* AI Features */}
            {activeSection === "ai-features" && (
              <div className="space-y-3">
                <h3
                  className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  AI Features
                </h3>

                <div className={`${cardClass} divide-y ${resolvedTheme === "light" ? "divide-gray-100" : "divide-white/5"}`}>
                  {([
                    { key: "ghostText" as const, label: "Ghost Text", desc: "AI-generated inline suggestions when input is empty" },
                    { key: "autoDetect" as const, label: "Auto-Detect Mode", desc: "Automatically classify input as command or agent prompt" },
                    { key: "adviceMode" as const, label: "Advice Mode", desc: "Ask AI for command suggestions before running" },
                    { key: "aiTabTitles" as const, label: "AI Tab Titles", desc: "Automatically generate tab titles from agent tasks" },
                    { key: "inputHints" as const, label: "Input Hints", desc: "Show keyboard shortcuts and mode hints below input" },
                  ]).map(({ key, label, desc }) => (
                    <div
                      key={key}
                      className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="flex flex-col gap-0.5">
                        <span className={`text-xs font-medium ${t.text}`}>{label}</span>
                        <span className={`text-[11px] ${t.textFaint}`}>{desc}</span>
                      </div>
                      <button
                        data-testid={`toggle-${key}`}
                        role="switch"
                        aria-checked={aiBehavior[key]}
                        onClick={() => updateAIBehavior({ [key]: !aiBehavior[key] })}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${aiBehavior[key]
                          ? "bg-blue-500"
                          : resolvedTheme === "light"
                            ? "bg-gray-300"
                            : "bg-white/15"
                          }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${aiBehavior[key] ? "translate-x-[18px]" : "translate-x-[3px]"
                            }`}
                        />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* View Mode */}
            {activeSection === "view" && (
              <div
                className="space-y-3"
              >
                <h3
                  className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  View Mode
                </h3>

                <div className={cardClass}>
                  <label className={`text-xs font-medium mb-2 block ${t.textMuted}`}>
                    Interface Style
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      {
                        id: "terminal" as const,
                        label: "Terminal",
                        desc: "Classic terminal + AI overlay",
                        icon: Terminal,
                        iconBg: "bg-gray-700 text-green-300",
                        activeBorder: "border-blue-500 bg-blue-500/10",
                      },
                      {
                        id: "agent" as const,
                        label: "Agent",
                        desc: "Chat-focused, AI-first",
                        icon: Bot,
                        iconBg: "bg-blue-500/30 text-blue-300",
                        activeBorder: "border-blue-500 bg-blue-500/10",
                      },
                    ] as const).map(({ id, label, desc, icon: Icon, iconBg, activeBorder }) => (
                      <motion.button
                        key={id}
                        data-testid={`view-mode-${id}`}
                        whileTap={{ scale: 0.96 }}
                        onClick={() => setViewMode(id)}
                        className={`p-2 border rounded-xl flex flex-col items-center gap-1.5 transition-colors ${viewMode === id
                          ? activeBorder
                          : `${t.borderSubtle} ${t.surfaceHover} bg-black/10`
                          }`}
                      >
                        <div className={`w-6 h-6 rounded-full ${iconBg} flex items-center justify-center`}>
                          <Icon className="w-3 h-3" />
                        </div>
                        <span className="text-[11px] font-medium">{label}</span>
                        <span className={`text-[10px] ${t.textFaint}`}>{desc}</span>
                      </motion.button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Appearance */}
            {activeSection === "appearance" && (
              <div
                className="space-y-3"
              >
                <h3
                  className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}
                >
                  <Palette className="w-3.5 h-3.5" />
                  Appearance
                </h3>

                <div className={cardClass}>
                  <label className={`text-xs font-medium mb-2 block ${t.textMuted}`}>
                    Theme
                  </label>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    {(
                      [
                        {
                          id: "light" as const,
                          label: "Light",
                          icon: Sun,
                          iconBg: "bg-amber-100 text-amber-600",
                          activeBorder: "border-blue-500 bg-blue-500/10",
                        },
                        {
                          id: "dark" as const,
                          label: "Dark",
                          icon: Moon,
                          iconBg: "bg-gray-700 text-blue-300",
                          activeBorder: "border-blue-500 bg-blue-500/10",
                        },
                        {
                          id: "system" as const,
                          label: "System",
                          icon: Laptop,
                          iconBg: "bg-gray-600 text-white",
                          activeBorder: "border-blue-500 bg-blue-500/10",
                        },
                        {
                          id: "modern" as const,
                          label: "Modern",
                          icon: Gem,
                          iconBg: "bg-blue-500/30 text-blue-300",
                          activeBorder:
                            "border-blue-500 bg-blue-500/10",
                        },
                      ] as const
                    ).map(({ id, label, icon: Icon, iconBg, activeBorder }) => (
                      <motion.button
                        key={id}
                        data-testid={`theme-${id}`}
                        whileTap={{ scale: 0.96 }}
                        onClick={() => setTheme(id)}
                        className={`p-2 border rounded-xl flex flex-col items-center gap-1.5 transition-colors ${theme === id
                          ? activeBorder
                          : `${t.borderSubtle} ${t.surfaceHover} bg-black/10`
                          }`}
                      >
                        <div
                          className={`w-6 h-6 rounded-full ${iconBg} flex items-center justify-center`}
                        >
                          <Icon className="w-3 h-3" />
                        </div>
                        <span className="text-[11px] font-medium">{label}</span>
                      </motion.button>
                    ))}
                  </div>
                </div>

                {/* Agent Status Bar toggle */}
                <div className={cardClass}>
                  <div className="flex items-center justify-between">
                    <div>
                      <label className={`text-xs font-medium ${t.textMuted}`}>Agent Status Bar</label>
                      <p className={`text-[11px] ${t.textFaint} mt-0.5`}>Show a status row below the tab bar with agent activity</p>
                    </div>
                    <button
                      role="switch"
                      aria-checked={!!appConfig.showAgentStatusBar}
                      onClick={() => updateAppConfig({ showAgentStatusBar: !appConfig.showAgentStatusBar })}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${appConfig.showAgentStatusBar
                        ? "bg-blue-500"
                        : resolvedTheme === "light" ? "bg-gray-300" : "bg-white/20"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${appConfig.showAgentStatusBar ? "translate-x-[18px]" : "translate-x-[3px]"}`}
                      />
                    </button>
                  </div>
                </div>

                <div className={cardClass}>
                  <div className="flex items-center justify-between">
                    <div>
                      <label className={`text-xs font-medium ${t.textMuted}`}>Desktop Notifications</label>
                      <p className={`text-[11px] ${t.textFaint} mt-0.5`}>While Tron is in the background, notify when a long command or an agent (Tron, Claude Code, Codex) finishes or needs approval</p>
                      <BrowserNotificationPermission />
                    </div>
                    <button
                      role="switch"
                      aria-checked={appConfig.desktopNotifications !== false}
                      onClick={() => updateAppConfig({ desktopNotifications: appConfig.desktopNotifications === false })}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${appConfig.desktopNotifications !== false
                        ? "bg-blue-500"
                        : resolvedTheme === "light" ? "bg-gray-300" : "bg-white/20"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${appConfig.desktopNotifications !== false ? "translate-x-[18px]" : "translate-x-[3px]"}`}
                      />
                    </button>
                  </div>
                </div>

                {/* Panel layout — global hide for the input / hints / footer.
                    These hide the region in ALL panels. Per-panel hiding is via
                    the hide buttons in the hints bar or the toggle hotkeys. */}
                <div className={cardClass}>
                  <div className="mb-1">
                    <label className={`text-xs font-medium ${t.textMuted}`}>Panel Layout</label>
                    <p className={`text-[11px] ${t.textFaint} mt-0.5`}>
                      Hide these areas in every panel. You can also hide them per-panel
                      with the hide buttons in the hints bar or the toggle shortcuts
                      (configurable under Keyboard Shortcuts).
                    </p>
                  </div>
                  {([
                    { key: "hidePanelInput", label: "Hide input box" },
                    { key: "hidePanelHints", label: "Hide hints bar" },
                    { key: "hidePanelFooter", label: "Hide footer (context bar)" },
                  ] as const).map(({ key, label }) => {
                    const on = !!appConfig[key];
                    return (
                      <div key={key} className="flex items-center justify-between py-1">
                        <span className={`text-[11px] ${t.textMuted}`}>{label}</span>
                        <button
                          role="switch"
                          aria-checked={on}
                          onClick={() => updateAppConfig({ [key]: !on })}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${on
                            ? "bg-blue-500"
                            : resolvedTheme === "light" ? "bg-gray-300" : "bg-white/20"
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[18px]" : "translate-x-[3px]"}`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Web Server (Electron only) */}
            {activeSection === "web-server" && window.electron && (
              <WebServerSection
                cardClass={cardClass}
                t={t}
                resolvedTheme={resolvedTheme}
              />
            )}

            {/* Updates (Electron only) */}
            {activeSection === "updates" && isElectronApp() && (
              <UpdatesSection
                cardClass={cardClass}
                t={t}
                resolvedTheme={resolvedTheme}
              />
            )}

            {/* SSH Profiles */}
            {activeSection === "ssh" && (
              <SSHProfilesSection
                cardClass={cardClass}
                t={t}
                resolvedTheme={resolvedTheme}
              />
            )}

            {/* Remote Servers */}
            {activeSection === "remote" && (
              <RemoteServersSection
                cardClass={cardClass}
                t={t}
                resolvedTheme={resolvedTheme}
              />
            )}

            {/* Storage (web mode only) */}
            {activeSection === "storage" && (
              <StorageSection
                cardClass={cardClass}
                t={t}
                resolvedTheme={resolvedTheme}
              />
            )}

            {/* Keyboard Shortcuts */}
            {activeSection === "shortcuts" && (
              <div
                className="space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3
                    className={`text-[11px] font-medium ${t.textFaint} uppercase tracking-wide flex items-center gap-2`}
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                    Keyboard Shortcuts
                  </h3>
                  <button
                    onClick={resetHotkeys}
                    className={`flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-lg border transition-colors ${t.border} ${t.textMuted} ${t.surfaceHover}`}
                    title="Reset all shortcuts to defaults"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                </div>

                <div className={`${cardClass} divide-y ${resolvedTheme === "light" ? "divide-gray-100" : "divide-white/5"}`}>
                  {Object.entries(HOTKEY_LABELS).map(([action, label]) => {
                    const combo = hotkeys[action] || DEFAULT_HOTKEYS[action] || "";
                    const isRecording = recordingAction === action;
                    const isDefault = combo === DEFAULT_HOTKEYS[action];
                    return (
                      <div
                        key={action}
                        className="flex items-center justify-between py-2 first:pt-0 last:pb-0"
                      >
                        <span className={`text-xs ${t.textMuted}`}>{label}</span>
                        <button
                          data-testid={`hotkey-${action}`}
                          onClick={() => setRecordingAction(isRecording ? null : action)}
                          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs transition-colors ${isRecording
                            ? "bg-blue-500/20 border border-blue-500 text-blue-300"
                            : `${t.surface} border ${t.borderSubtle} ${t.surfaceHover} ${t.text}`
                            }`}
                          title={isRecording ? "Press a key combo... (Esc to cancel)" : "Click to change"}
                        >
                          {isRecording ? (
                            <span className="text-[11px]">Press keys...</span>
                          ) : (
                            <>
                              {formatHotkey(combo).split("").map((ch, i) => (
                                <span
                                  key={i}
                                  className={`inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded text-[11px] font-medium ${resolvedTheme === "light"
                                    ? "bg-gray-100 text-gray-700 border border-gray-200"
                                    : "bg-white/10 text-gray-200 border border-white/10"
                                    }`}
                                >
                                  {ch}
                                </span>
                              ))}
                              {!isDefault && (
                                <span className="text-[10px] text-blue-400 ml-1">edited</span>
                              )}
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
        </div>
      </div>
      <Modal show={!!confirm} resolvedTheme={resolvedTheme} onClose={()=>setConfirm(null)}
        title={confirm==="clear"?"Remove saved provider?":"Apply to all terminals?"}
        description={confirm==="clear"?"This removes the saved connection and switches affected terminals to the default provider.":"Use "+config.model+" in all terminals, including those with a different model selected."}
        maxWidth="max-w-sm"
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setConfirm(null) },
          { label: confirm==="clear"?"Remove":"Apply to all", type: "primary", onClick: () => confirm && commit(confirm) },
        ]}/>
    </div >
  );
};

export default SettingsPane;
