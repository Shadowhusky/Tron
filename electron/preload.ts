import { contextBridge, ipcRenderer, webUtils } from "electron";


// Channel allowlists — only these channels can be used from the renderer
const ALLOWED_INVOKE_CHANNELS = [
  "terminal.create",
  "terminal.sessionExists",
  "terminal.foreground",
  "terminal.whenStarted",
  "terminal.checkCommand",
  "terminal.exec",
  "terminal.execInTerminal",
  "terminal.getCwd",
  "terminal.getCompletions",
  "terminal.getHistory",
  "terminal.readHistory",
  "terminal.clearHistory",
  "terminal.setHistory",
  "terminal.scanCommands",
  "terminal.getSystemInfo",
  "ai.testConnection",
  "system.selectFolder",
  "config.read",
  "config.write",
  "config.getSystemPaths",
  "sessions.read",
  "sessions.write",
  "storage.keychain",
  "storage.broken",
  "file.saveTempImage",
  "file.writeFile",
  "file.readFile",
  "file.editFile",
  "file.listDir",
  "file.searchDir",
  "shell.openExternal",
  "browser.probe",
  "shell.openPath",
  "shell.showItemInFolder",
  "system.flushStorage",
  "log.saveSessionLog",
  "connections.discover",
  "connections.reach",
  "ssh.inspectHost",
  "ssh.chooseKey",
  "ssh.connect",
  "ssh.testConnection",
  "ssh.disconnect",
  "ssh.profiles.read",
  "ssh.profiles.write",
  "ssh.forward.add",
  "ssh.forward.remove",
  "ssh.forward.list",
  "remote.profiles.read",
  "remote.profiles.write",
  "savedTabs.read",
  "savedTabs.write",
  "terminal.getShellHistory",
  "terminal.history.getStats",
  "terminal.history.clearAll",
  "webServer.start",
  "webServer.stop",
  "webServer.status",
  "webServer.checkPort",
  "webServer.killPort",
  "devices.list",
  "devices.code",
  "devices.remove",
  "devices.open",
  "devices.self",
  "updater.checkForUpdates",
  "updater.downloadUpdate",
  "updater.quitAndInstall",
  "updater.getStatus",
  "updater.getVersion",
  "clipboard.readImage",
  "clipboard.readFilePaths",
  "web.search",
  "web.fetch",
  "skills.discover",
  "skills.read",
  "rules.read",
  "project.files",
  "agent.findResumeSession",
  "cliAgent.detect",
  "cliAgent.start",
  "cliAgent.respond",
  "cliAgent.stop",
  "cliAgent.complete",
  "mcp.list",
  "mcp.switch",
  "mcp.add",
  "mcp.remove",
  "mcp.retry",
  "mcp.signIn",
  "mcp.signOut",
  "mcp.tools",
  "mcp.describe",
  "mcp.call",
  "mcp.result",
  "mcp.cancel",
  "changes",
] as const;

const ALLOWED_SEND_CHANNELS = [
  "terminal.write",
  "terminal.resize",
  "terminal.drawn",
  "terminal.close",
  "window.closeHeard",
  "window.closeConfirmed",
  "window.closeCancelled",
  "window.themeChanged",
  "trouble.note",
  "app.names",
] as const;

const ALLOWED_RECEIVE_CHANNELS = [
  "terminal.incomingData",
  "terminal.exit",
  "menu.createTab",
  "menu.closeTab",
  "menu.bringBack",
  "window.confirmClose",
  "ssh.statusChange",
  "ssh.forwardsChanged",
  "devices.changed",
  "power.wake",
  "updater.status",
  "updater.downloadProgress",
  "cliAgent.event",
  "mcp.changed",
] as const;

type InvokeChannel = (typeof ALLOWED_INVOKE_CHANNELS)[number];
type SendChannel = (typeof ALLOWED_SEND_CHANNELS)[number];

const invokeSet = new Set<string>(ALLOWED_INVOKE_CHANNELS);
const sendSet = new Set<string>(ALLOWED_SEND_CHANNELS);
const receiveSet = new Set<string>(ALLOWED_RECEIVE_CHANNELS);

// This computer's shells run in a process of their own and talk to the page through a port, past the main process.
const shellSessions = new Set<string>();
const fromShells = new Map<string, Set<(message: unknown) => void>>([
  ["terminal.incomingData", new Set()],
  ["terminal.exit", new Set()],
]);
const histories = new Map<number, (text: string | null) => void>();
let shells: MessagePort | null = null;
let asked = 0;

ipcRenderer.on("terminal.port", ({ ports: [port] }) => {
  shells?.close();
  for (const answer of histories.values()) answer(null);
  histories.clear();
  shells = port;
  port.onmessage = ({ data }) => {
    if (data.type === "history") {
      histories.get(data.n)?.(data.text);
      histories.delete(data.n);
      return;
    }
    for (const listener of fromShells.get(data.type === "exit" ? "terminal.exit" : "terminal.incomingData") ?? []) listener(data);
  };
});
ipcRenderer.send("terminal.connect");

/** Asked through the port, the history cannot overtake output that the page has not seen yet. */
function historyFromShells(port: MessagePort, id: string): Promise<string> {
  const n = ++asked;
  return new Promise<string | null>((resolve) => {
    histories.set(n, resolve);
    port.postMessage({ type: "terminal.getHistory", n, id });
  }).then((text) => text ?? ipcRenderer.invoke("terminal.getHistory", id));
}

// Use Object.defineProperty instead of contextBridge.exposeInMainWorld so that
// remote-bridge.ts can replace window.electron.ipcRenderer with a routing wrapper.
// contextBridge freezes the property (non-writable, non-configurable), which prevents
// IPC routing for remote server connections from within the Electron app.
const electronAPI = {
  modelProxy: process.argv.find((arg) => arg.startsWith("--model-proxy="))?.slice("--model-proxy=".length),
  /** Where a dropped or pasted file is on this computer. Empty for one that is not on the disk. */
  pathOf: (file: File) => webUtils.getPathForFile(file),
  ipcRenderer: {
    invoke: (channel: InvokeChannel, data?: any) => {
      if (!invokeSet.has(channel)) {
        throw new Error(`IPC invoke not allowed: ${channel}`);
      }
      const answer = ipcRenderer.invoke(channel, data);
      if (channel === "terminal.create") void answer.then((created) => created?.sessionId && shellSessions.add(created.sessionId), () => {});
      return answer;
    },
    send: (channel: SendChannel, data: any) => {
      if (!sendSet.has(channel)) {
        throw new Error(`IPC send not allowed: ${channel}`);
      }
      if (shells && (channel === "terminal.write" || channel === "terminal.drawn") && shellSessions.has(data?.id)) {
        shells.postMessage({ type: channel, ...data });
      } else ipcRenderer.send(channel, data);
    },
    on: (channel: string, func: (...args: any[]) => void) => {
      // Allow both static receive channels and dynamic terminal.echo:* channels
      if (!receiveSet.has(channel) && !channel.startsWith("terminal.echo:")) {
        throw new Error(`IPC on not allowed: ${channel}`);
      }
      const subscription = (_event: any, ...args: any[]) => func(...args);
      ipcRenderer.on(channel, subscription);
      fromShells.get(channel)?.add(func);
      return () => {
        ipcRenderer.removeListener(channel, subscription);
        fromShells.get(channel)?.delete(func);
      };
    },
    once: (channel: string, func: (...args: any[]) => void) => {
      if (!receiveSet.has(channel) && !channel.startsWith("terminal.echo:")) {
        throw new Error(`IPC once not allowed: ${channel}`);
      }
      ipcRenderer.once(channel, (_event, ...args) => func(...args));
    },
    removeListener: (channel: string, func: (...args: any[]) => void) => {
      ipcRenderer.removeListener(channel, func);
    },
    // Typed helpers for specific IPC calls
    checkCommand: (command: string) =>
      ipcRenderer.invoke("terminal.checkCommand", command),
    getCwd: (sessionId: string) =>
      ipcRenderer.invoke("terminal.getCwd", sessionId),
    getCompletions: (prefix: string, cwd?: string, sessionId?: string) =>
      ipcRenderer.invoke("terminal.getCompletions", { prefix, cwd, sessionId }),
    getHistory: (sessionId: string) =>
      shells && shellSessions.has(sessionId)
        ? historyFromShells(shells, sessionId)
        : ipcRenderer.invoke("terminal.getHistory", sessionId),
    scanCommands: () =>
      ipcRenderer.invoke("terminal.scanCommands") as Promise<string[]>,
    getShellHistory: () =>
      ipcRenderer.invoke("terminal.getShellHistory") as Promise<string[]>,
    exec: (sessionId: string, command: string) =>
      ipcRenderer.invoke("terminal.exec", { sessionId, command }),
    execInTerminal: (sessionId: string, command: string) =>
      ipcRenderer.invoke("terminal.execInTerminal", { sessionId, command }),
    // Config
    readConfig: () =>
      ipcRenderer.invoke("config.read") as Promise<Record<string, unknown> | null>,
    writeConfig: (data: Record<string, unknown>) =>
      ipcRenderer.invoke("config.write", data) as Promise<boolean>,
    // Sessions (agent state)
    readSessions: () =>
      ipcRenderer.invoke("sessions.read") as Promise<Record<string, unknown> | null>,
    writeSessions: (data: Record<string, unknown>) =>
      ipcRenderer.invoke("sessions.write", data) as Promise<boolean>,
    writeSessionsSync: (data: Record<string, unknown>) =>
      ipcRenderer.sendSync("sessions.writeSync", data) as boolean,
    getSystemPaths: () =>
      ipcRenderer.invoke("config.getSystemPaths") as Promise<Record<string, string>>,
    getSystemInfo: (sessionId?: string) =>
      ipcRenderer.invoke("terminal.getSystemInfo", sessionId) as Promise<{
        platform: string;
        arch: string;
        shell: string;
        release: string;
        consoleBuild?: number;
      }>,
    // System
    testAIConnection: (config: {
      provider: string;
      model: string;
      apiKey?: string;
      baseUrl?: string;
    }) => ipcRenderer.invoke("ai.testConnection", config),
    selectFolder: (defaultPath?: string) =>
      ipcRenderer.invoke("system.selectFolder", defaultPath) as Promise<string | null>,
    openExternal: (url: string) =>
      ipcRenderer.invoke("shell.openExternal", url) as Promise<void>,
    listDir: (dirPath: string) =>
      ipcRenderer.invoke("file.listDir", { dirPath }) as Promise<{
        success: boolean;
        contents?: { name: string; isDirectory: boolean }[];
        error?: string;
      }>,
    searchDir: (dirPath: string, query: string) =>
      ipcRenderer.invoke("file.searchDir", { dirPath, query }) as Promise<{
        success: boolean;
        results?: { file: string; line: number; content: string }[];
        error?: string;
      }>,
    openPath: (filePath: string) =>
      ipcRenderer.invoke("shell.openPath", filePath) as Promise<string>,
    showItemInFolder: (filePath: string) =>
      ipcRenderer.invoke("shell.showItemInFolder", filePath) as Promise<void>,
    flushStorage: () =>
      ipcRenderer.invoke("system.flushStorage") as Promise<void>,
    saveSessionLog: (data: {
      sessionId: string;
      session: Record<string, unknown>;
      interactions: unknown[];
      agentThread: unknown[];
      contextSummary?: string;
    }) =>
      ipcRenderer.invoke("log.saveSessionLog", data) as Promise<{
        success: boolean;
        logId?: string;
        filePath?: string;
        error?: string;
      }>,
    // SSH
    testSSHConnection: (config: any) =>
      ipcRenderer.invoke("ssh.testConnection", config) as Promise<{ success: boolean; error?: string }>,
    disconnectSSH: (sessionId: string) =>
      ipcRenderer.invoke("ssh.disconnect", sessionId) as Promise<boolean>,
    readSSHProfiles: () =>
      ipcRenderer.invoke("ssh.profiles.read") as Promise<any[]>,
    writeSSHProfiles: (profiles: any[]) =>
      ipcRenderer.invoke("ssh.profiles.write", profiles) as Promise<boolean>,
    readRemoteProfiles: () =>
      ipcRenderer.invoke("remote.profiles.read") as Promise<any[]>,
    writeRemoteProfiles: (profiles: any[]) =>
      ipcRenderer.invoke("remote.profiles.write", profiles) as Promise<boolean>,
    // Sync Tabs
    readSyncTabs: () =>
      ipcRenderer.invoke("savedTabs.read") as Promise<any[]>,
    writeSyncTabs: (tabs: any[]) =>
      ipcRenderer.invoke("savedTabs.write", tabs) as Promise<boolean>,
    // Terminal history stats (web mode only — Electron stubs return empty)
    getPersistedHistoryStats: () =>
      ipcRenderer.invoke("terminal.history.getStats") as Promise<{ fileCount: number; totalBytes: number }>,
    clearAllPersistedHistory: () =>
      ipcRenderer.invoke("terminal.history.clearAll") as Promise<{ deletedCount: number }>,
    // Web Server
    startWebServer: (port: number, expose?: boolean) =>
      ipcRenderer.invoke("webServer.start", port, expose) as Promise<{ success: boolean; port?: number; error?: string }>,
    stopWebServer: () =>
      ipcRenderer.invoke("webServer.stop") as Promise<{ success: boolean }>,
    getWebServerStatus: () =>
      ipcRenderer.invoke("webServer.status") as Promise<{ running: boolean; port: number | null; expose: boolean; localIPs: string[]; error: string | null }>,
    checkPort: (port: number) =>
      ipcRenderer.invoke("webServer.checkPort", port) as Promise<{ available: boolean; by?: string }>,
    killPort: (port: number) =>
      ipcRenderer.invoke("webServer.killPort", port) as Promise<{ success: boolean }>,
    // Updater
    checkForUpdates: () =>
      ipcRenderer.invoke("updater.checkForUpdates") as Promise<void>,
    downloadUpdate: () =>
      ipcRenderer.invoke("updater.downloadUpdate") as Promise<void>,
    quitAndInstall: () =>
      ipcRenderer.invoke("updater.quitAndInstall") as Promise<void>,
    getUpdateStatus: () =>
      ipcRenderer.invoke("updater.getStatus") as Promise<{
        status: string;
        updateInfo: { version: string; releaseNotes?: string } | null;
        downloadProgress: { percent: number; bytesPerSecond: number; transferred: number; total: number } | null;
        lastError: string | null;
      }>,
    getAppVersion: () =>
      ipcRenderer.invoke("updater.getVersion") as Promise<string>,
    readClipboardImage: () =>
      ipcRenderer.invoke("clipboard.readImage") as Promise<string | null>,
    readClipboardFilePaths: () =>
      ipcRenderer.invoke("clipboard.readFilePaths") as Promise<string[] | null>,
    /** Walk standard skill directories under cwd + ~ — Anthropic Agent
     *  Skills format. Returns {name, description, path, source} entries
     *  parseable from SKILL.md YAML front-matter. Free interop with the
     *  Claude Code / Warp / Cursor / Codex skill ecosystems. */
    discoverSkills: (cwd?: string) =>
      ipcRenderer.invoke("skills.discover", { cwd }) as Promise<
        Array<{
          name: string;
          description: string;
          path: string;
          source: string;
        }>
      >,
    readSkill: (path: string) =>
      ipcRenderer.invoke("skills.read", { path }) as Promise<{
        success: boolean;
        content?: string;
        error?: string;
      }>,
  },
};

// Expose via contextBridge to "_electronBridge" (frozen/read-only).
// main.tsx copies this to a writable "window.electron" so that
// remote-bridge.ts can swap ipcRenderer with a routing wrapper
// for remote server connections.
contextBridge.exposeInMainWorld("_electronBridge", electronAPI);
