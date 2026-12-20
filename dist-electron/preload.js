"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
// Channel allowlists — only these channels can be used from the renderer
const ALLOWED_INVOKE_CHANNELS = [
    "terminal.create",
    "terminal.sessionExists",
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
    "agent.findResumeSession",
    "cliAgent.detect",
    "cliAgent.start",
    "cliAgent.respond",
    "cliAgent.stop",
    "cliAgent.complete",
];
const ALLOWED_SEND_CHANNELS = [
    "terminal.write",
    "terminal.resize",
    "terminal.close",
    "window.closeConfirmed",
    "window.closeCancelled",
    "window.themeChanged",
];
const ALLOWED_RECEIVE_CHANNELS = [
    "terminal.incomingData",
    "terminal.exit",
    "menu.createTab",
    "menu.closeTab",
    "window.confirmClose",
    "window.forceClose",
    "ssh.statusChange",
    "ssh.forwardsChanged",
    "updater.status",
    "updater.downloadProgress",
    "cliAgent.event",
];
const invokeSet = new Set(ALLOWED_INVOKE_CHANNELS);
const sendSet = new Set(ALLOWED_SEND_CHANNELS);
const receiveSet = new Set(ALLOWED_RECEIVE_CHANNELS);
// Use Object.defineProperty instead of contextBridge.exposeInMainWorld so that
// remote-bridge.ts can replace window.electron.ipcRenderer with a routing wrapper.
// contextBridge freezes the property (non-writable, non-configurable), which prevents
// IPC routing for remote server connections from within the Electron app.
const electronAPI = {
    ipcRenderer: {
        invoke: (channel, data) => {
            if (!invokeSet.has(channel)) {
                throw new Error(`IPC invoke not allowed: ${channel}`);
            }
            return electron_1.ipcRenderer.invoke(channel, data);
        },
        send: (channel, data) => {
            if (!sendSet.has(channel)) {
                throw new Error(`IPC send not allowed: ${channel}`);
            }
            electron_1.ipcRenderer.send(channel, data);
        },
        on: (channel, func) => {
            // Allow both static receive channels and dynamic terminal.echo:* channels
            if (!receiveSet.has(channel) && !channel.startsWith("terminal.echo:")) {
                throw new Error(`IPC on not allowed: ${channel}`);
            }
            const subscription = (_event, ...args) => func(...args);
            electron_1.ipcRenderer.on(channel, subscription);
            return () => electron_1.ipcRenderer.removeListener(channel, subscription);
        },
        once: (channel, func) => {
            if (!receiveSet.has(channel) && !channel.startsWith("terminal.echo:")) {
                throw new Error(`IPC once not allowed: ${channel}`);
            }
            electron_1.ipcRenderer.once(channel, (_event, ...args) => func(...args));
        },
        removeListener: (channel, func) => {
            electron_1.ipcRenderer.removeListener(channel, func);
        },
        // Typed helpers for specific IPC calls
        checkCommand: (command) => electron_1.ipcRenderer.invoke("terminal.checkCommand", command),
        getCwd: (sessionId) => electron_1.ipcRenderer.invoke("terminal.getCwd", sessionId),
        getCompletions: (prefix, cwd, sessionId) => electron_1.ipcRenderer.invoke("terminal.getCompletions", { prefix, cwd, sessionId }),
        getHistory: (sessionId) => electron_1.ipcRenderer.invoke("terminal.getHistory", sessionId),
        scanCommands: () => electron_1.ipcRenderer.invoke("terminal.scanCommands"),
        getShellHistory: () => electron_1.ipcRenderer.invoke("terminal.getShellHistory"),
        exec: (sessionId, command) => electron_1.ipcRenderer.invoke("terminal.exec", { sessionId, command }),
        execInTerminal: (sessionId, command) => electron_1.ipcRenderer.invoke("terminal.execInTerminal", { sessionId, command }),
        // Config
        readConfig: () => electron_1.ipcRenderer.invoke("config.read"),
        writeConfig: (data) => electron_1.ipcRenderer.invoke("config.write", data),
        // Sessions (agent state)
        readSessions: () => electron_1.ipcRenderer.invoke("sessions.read"),
        writeSessions: (data) => electron_1.ipcRenderer.invoke("sessions.write", data),
        writeSessionsSync: (data) => electron_1.ipcRenderer.sendSync("sessions.writeSync", data),
        getSystemPaths: () => electron_1.ipcRenderer.invoke("config.getSystemPaths"),
        getSystemInfo: (sessionId) => electron_1.ipcRenderer.invoke("terminal.getSystemInfo", sessionId),
        // System
        testAIConnection: (config) => electron_1.ipcRenderer.invoke("ai.testConnection", config),
        selectFolder: (defaultPath) => electron_1.ipcRenderer.invoke("system.selectFolder", defaultPath),
        openExternal: (url) => electron_1.ipcRenderer.invoke("shell.openExternal", url),
        listDir: (dirPath) => electron_1.ipcRenderer.invoke("file.listDir", { dirPath }),
        searchDir: (dirPath, query) => electron_1.ipcRenderer.invoke("file.searchDir", { dirPath, query }),
        openPath: (filePath) => electron_1.ipcRenderer.invoke("shell.openPath", filePath),
        showItemInFolder: (filePath) => electron_1.ipcRenderer.invoke("shell.showItemInFolder", filePath),
        flushStorage: () => electron_1.ipcRenderer.invoke("system.flushStorage"),
        saveSessionLog: (data) => electron_1.ipcRenderer.invoke("log.saveSessionLog", data),
        // SSH
        connectSSH: (config) => electron_1.ipcRenderer.invoke("ssh.connect", config),
        testSSHConnection: (config) => electron_1.ipcRenderer.invoke("ssh.testConnection", config),
        disconnectSSH: (sessionId) => electron_1.ipcRenderer.invoke("ssh.disconnect", sessionId),
        readSSHProfiles: () => electron_1.ipcRenderer.invoke("ssh.profiles.read"),
        writeSSHProfiles: (profiles) => electron_1.ipcRenderer.invoke("ssh.profiles.write", profiles),
        readRemoteProfiles: () => electron_1.ipcRenderer.invoke("remote.profiles.read"),
        writeRemoteProfiles: (profiles) => electron_1.ipcRenderer.invoke("remote.profiles.write", profiles),
        // Sync Tabs
        readSyncTabs: () => electron_1.ipcRenderer.invoke("savedTabs.read"),
        writeSyncTabs: (tabs) => electron_1.ipcRenderer.invoke("savedTabs.write", tabs),
        // Terminal history stats (web mode only — Electron stubs return empty)
        getPersistedHistoryStats: () => electron_1.ipcRenderer.invoke("terminal.history.getStats"),
        clearAllPersistedHistory: () => electron_1.ipcRenderer.invoke("terminal.history.clearAll"),
        // Web Server
        startWebServer: (port, expose) => electron_1.ipcRenderer.invoke("webServer.start", port, expose),
        stopWebServer: () => electron_1.ipcRenderer.invoke("webServer.stop"),
        getWebServerStatus: () => electron_1.ipcRenderer.invoke("webServer.status"),
        checkPort: (port) => electron_1.ipcRenderer.invoke("webServer.checkPort", port),
        killPort: (port) => electron_1.ipcRenderer.invoke("webServer.killPort", port),
        // Updater
        checkForUpdates: () => electron_1.ipcRenderer.invoke("updater.checkForUpdates"),
        downloadUpdate: () => electron_1.ipcRenderer.invoke("updater.downloadUpdate"),
        quitAndInstall: () => electron_1.ipcRenderer.invoke("updater.quitAndInstall"),
        getUpdateStatus: () => electron_1.ipcRenderer.invoke("updater.getStatus"),
        getAppVersion: () => electron_1.ipcRenderer.invoke("updater.getVersion"),
        readClipboardImage: () => electron_1.ipcRenderer.invoke("clipboard.readImage"),
        readClipboardFilePaths: () => electron_1.ipcRenderer.invoke("clipboard.readFilePaths"),
        /** Walk standard skill directories under cwd + ~ — Anthropic Agent
         *  Skills format. Returns {name, description, path, source} entries
         *  parseable from SKILL.md YAML front-matter. Free interop with the
         *  Claude Code / Warp / Cursor / Codex skill ecosystems. */
        discoverSkills: (cwd) => electron_1.ipcRenderer.invoke("skills.discover", { cwd }),
        readSkill: (path) => electron_1.ipcRenderer.invoke("skills.read", { path }),
    },
};
// Expose via contextBridge to "_electronBridge" (frozen/read-only).
// main.tsx copies this to a writable "window.electron" so that
// remote-bridge.ts can swap ipcRenderer with a routing wrapper
// for remote server connections.
electron_1.contextBridge.exposeInMainWorld("_electronBridge", electronAPI);
//# sourceMappingURL=preload.js.map