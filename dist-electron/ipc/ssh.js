"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sshSessions = exports.sshSessionIds = void 0;
exports.registerSSHHandlers = registerSSHHandlers;
exports.cleanupAllSSHSessions = cleanupAllSSHSessions;
const connections_cjs_1 = __importDefault(require("../../shared/connections.cjs"));
const electron_1 = require("electron");
const ssh2_1 = require("ssh2");
const completions_1 = require("./completions");
const terminal_1 = require("./terminal");
const sshForward_1 = require("./sshForward");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
// --- Friendly error messages ---
function friendlySSHError(err, config) {
    const msg = err.message || "";
    if (/All configured authentication methods failed/i.test(msg)) {
        if (config.authMethod === "password") {
            return `Authentication failed — incorrect password for ${config.username}@${config.host}`;
        }
        else if (config.authMethod === "key") {
            return `Authentication failed — the server rejected the private key for ${config.username}@${config.host}. Check that the key is authorized and the passphrase is correct.`;
        }
        else if (config.authMethod === "agent") {
            return `Authentication failed — SSH agent has no key accepted by ${config.host}. Make sure your agent has the correct key loaded.`;
        }
        return `Authentication failed for ${config.username}@${config.host}`;
    }
    if (/ECONNREFUSED/i.test(msg)) {
        return `Connection refused — ${config.host}:${config.port || 22} is not accepting SSH connections`;
    }
    if (/ENOTFOUND|getaddrinfo/i.test(msg)) {
        return `Host not found — could not resolve "${config.host}"`;
    }
    if (/ETIMEDOUT|timed? ?out/i.test(msg)) {
        return `Connection timed out — ${config.host}:${config.port || 22} did not respond`;
    }
    if (/EHOSTUNREACH/i.test(msg)) {
        return `Host unreachable — cannot reach ${config.host}`;
    }
    if (/ECONNRESET/i.test(msg)) {
        return `Connection reset by ${config.host}`;
    }
    if (/no such file|ENOENT/i.test(msg) && config.authMethod === "key") {
        return `Private key file not found: ${config.privateKeyPath}`;
    }
    return msg;
}
// --- SSH Session Class ---
let nextSyntheticPid = -1000;
class SSHSession {
    constructor() {
        this.channel = null;
        this.dataListeners = [];
        // The first output can arrive with the answer that opens the shell, before anyone listens.
        this.unheard = "";
        this.exitListeners = [];
        this._connected = false;
        this.cachedCwd = null;
        this.cachedSystemInfo = null;
        this.pid = nextSyntheticPid--;
        this.client = new ssh2_1.Client();
    }
    get connected() { return this._connected; }
    get sshClient() { return this.client; }
    /** Gives up at once, also while the host has not answered yet. */
    abandon() { this.client.destroy(); }
    async connect(config, cols, rows) {
        const trust = connections_cjs_1.default.verify(config, readProfiles());
        config.fingerprint = trust.pin;
        if (config.authMethod === "agent" && !process.env.SSH_AUTH_SOCK)
            throw new Error("SSH agent not available on the Tron host. Select a key file or password.");
        if (config.authMethod === "password" && !config.password)
            throw new Error("No saved password. Open SSH Connection and enter a password.");
        const connectConfig = {
            ...trust.options,
            host: config.host,
            port: config.port || 22,
            username: config.username,
            readyTimeout: 10000,
            keepaliveInterval: 15000,
            keepaliveCountMax: 3,
        };
        if (config.authMethod === "password") {
            connectConfig.password = config.password;
        }
        else if (config.authMethod === "key") {
            if (config.privateKeyPath) {
                const keyPath = config.privateKeyPath.replace(/^~/, os_1.default.homedir());
                connectConfig.privateKey = fs_1.default.readFileSync(keyPath);
            }
            if (config.passphrase) {
                connectConfig.passphrase = config.passphrase;
            }
        }
        else if (config.authMethod === "agent") {
            connectConfig.agent = process.env.SSH_AUTH_SOCK;
        }
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error("SSH connection timed out"));
                this.client.end();
            }, 15000);
            this.client.on("ready", () => {
                this.client.shell({ term: "xterm-256color", cols, rows }, (err, stream) => {
                    clearTimeout(timeout);
                    if (err) {
                        this.client.end();
                        reject(err);
                        return;
                    }
                    this._connected = true;
                    this.channel = stream;
                    stream.on("data", (data) => this.receive(data.toString("utf-8")));
                    stream.stderr?.on("data", (data) => this.receive(data.toString("utf-8")));
                    stream.on("close", () => {
                        this.client.end();
                        this._connected = false;
                        for (const listener of this.exitListeners)
                            listener({ exitCode: 0 });
                    });
                    resolve();
                });
            });
            this.client.on("error", (err) => {
                clearTimeout(timeout);
                this._connected = false;
                reject(new Error(trust.error() || friendlySSHError(err, config)));
            });
            this.client.on("close", () => {
                clearTimeout(timeout);
                reject(new Error(trust.error() || "SSH connection closed before the shell opened."));
                this._connected = false;
                for (const listener of this.exitListeners)
                    listener({ exitCode: 0 });
            });
            try {
                this.client.connect(connectConfig);
            }
            catch (error) {
                clearTimeout(timeout);
                reject(error);
            }
        });
    }
    receive(data) {
        if (!this.dataListeners.length)
            this.unheard += data;
        else
            for (const listener of this.dataListeners)
                listener(data);
    }
    onData(cb) {
        this.dataListeners.push(cb);
        if (this.unheard) {
            const first = this.unheard;
            this.unheard = "";
            cb(first);
        }
        return {
            dispose: () => {
                const idx = this.dataListeners.indexOf(cb);
                if (idx >= 0)
                    this.dataListeners.splice(idx, 1);
            },
        };
    }
    onExit(cb) {
        this.exitListeners.push(cb);
        return {
            dispose: () => {
                const idx = this.exitListeners.indexOf(cb);
                if (idx >= 0)
                    this.exitListeners.splice(idx, 1);
            },
        };
    }
    write(data) {
        if (this.channel)
            this.channel.write(data);
    }
    resize(cols, rows) {
        if (this.channel)
            this.channel.setWindow(rows, cols, rows * 16, cols * 8);
    }
    kill() {
        try {
            this.channel?.close();
        }
        catch { /* ignore */ }
        try {
            this.client.end();
        }
        catch { /* ignore */ }
        this._connected = false;
    }
    async exec(command, timeout = 30000) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("SSH exec timed out")), timeout);
            this.client.exec(command, (err, stream) => {
                if (err) {
                    clearTimeout(timer);
                    reject(err);
                    return;
                }
                let stdout = "";
                let stderr = "";
                stream.on("data", (data) => { stdout += data.toString("utf-8"); });
                stream.stderr.on("data", (data) => { stderr += data.toString("utf-8"); });
                stream.on("close", (code) => {
                    clearTimeout(timer);
                    resolve({ stdout, stderr, exitCode: code ?? 0 });
                });
            });
        });
    }
    async getCwd() {
        try {
            const result = await this.exec("pwd", 5000);
            const cwd = result.stdout.trim();
            if (cwd) {
                this.cachedCwd = cwd;
                return cwd;
            }
            return this.cachedCwd;
        }
        catch {
            return this.cachedCwd;
        }
    }
    async getSystemInfo() {
        if (this.cachedSystemInfo)
            return this.cachedSystemInfo;
        try {
            const [p, a, s, r] = await Promise.all([
                this.exec("uname -s", 5000),
                this.exec("uname -m", 5000),
                this.exec("echo $SHELL", 5000),
                this.exec("uname -r", 5000),
            ]);
            this.cachedSystemInfo = {
                platform: p.stdout.trim().toLowerCase() || "linux",
                arch: a.stdout.trim() || "unknown",
                shell: path_1.default.basename(s.stdout.trim() || "bash"),
                release: r.stdout.trim() || "unknown",
            };
            return this.cachedSystemInfo;
        }
        catch {
            return { platform: "linux", arch: "unknown", shell: "bash", release: "unknown" };
        }
    }
    async getCompletions(prefix) {
        try {
            const result = await this.exec((0, completions_1.completionCommand)(prefix), 5000);
            const results = result.stdout.trim().split("\n").filter(Boolean);
            return [...new Set(results)].sort((a, b) => a.length - b.length).slice(0, 15);
        }
        catch {
            return [];
        }
    }
    async checkCommand(command) {
        try {
            const result = await this.exec(`which ${command}`, 5000);
            return result.exitCode === 0;
        }
        catch {
            return false;
        }
    }
}
// --- Tracking ---
exports.sshSessionIds = new Set();
exports.sshSessions = new Map();
/** Still connecting, so that `ssh.disconnect` can cancel them. */
const connecting = new Map();
/** sessionId → SSH profile id, so forwards can be remembered per profile. */
const sshSessionProfiles = new Map();
let emitForwards = () => { };
const forwardManager = new sshForward_1.ForwardManager((sessionId, forwards) => emitForwards(sessionId, forwards));
// --- Profile Persistence ---
function getProfilesPath() {
    const dir = path_1.default.join(electron_1.app.getPath("userData"), "ssh-profiles");
    if (!fs_1.default.existsSync(dir))
        fs_1.default.mkdirSync(dir, { recursive: true });
    return path_1.default.join(dir, "profiles.json");
}
function readProfiles() {
    try {
        const filePath = getProfilesPath();
        if (!fs_1.default.existsSync(filePath))
            return [];
        return JSON.parse(fs_1.default.readFileSync(filePath, "utf-8"));
    }
    catch {
        return [];
    }
}
function writeProfiles(profiles) {
    try {
        fs_1.default.writeFileSync(getProfilesPath(), JSON.stringify(profiles, null, 2), { encoding: "utf-8", mode: 0o600 });
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Run a profile's remembered forwards on one of its live sessions (the newest)
 * — once per profile, so splits and duplicate tabs don't each grab a port.
 * Called on connect and when a session ends, which hands the forwards over.
 */
function applyRememberedForwards(profileId) {
    const specs = readProfiles().find((p) => p.id === profileId)?.forwards || [];
    if (!specs.length)
        return;
    const live = [...sshSessionProfiles].filter(([sid, pid]) => pid === profileId && exports.sshSessions.has(sid)).map(([sid]) => sid);
    const target = live[live.length - 1];
    if (!target)
        return;
    const running = live.flatMap((sid) => forwardManager.list(sid));
    for (const spec of (0, sshForward_1.missingRememberedForwards)(specs, running)) {
        forwardManager.add(target, exports.sshSessions.get(target).sshClient, spec, { persist: true }).catch(() => { });
    }
}
function updateProfileForwards(sessionId, update) {
    const profileId = sshSessionProfiles.get(sessionId);
    if (!profileId)
        return;
    const profiles = readProfiles();
    const profile = profiles.find((p) => p.id === profileId);
    if (!profile)
        return;
    profile.forwards = update(profile.forwards || []);
    writeProfiles(profiles);
}
// --- Register IPC Handlers ---
function registerSSHHandlers(getMainWindow, getSessions, getSessionHistory) {
    emitForwards = (sessionId, forwards) => {
        const win = getMainWindow();
        if (win && !win.isDestroyed())
            win.webContents.send("ssh.forwardsChanged", { sessionId, forwards });
    };
    electron_1.ipcMain.handle("connections.discover", (_, data) => connections_cjs_1.default.discover(data.source, data.refresh));
    electron_1.ipcMain.handle("connections.reach", (_, config) => connections_cjs_1.default.reach(config));
    electron_1.ipcMain.handle("ssh.inspectHost", (_, config) => connections_cjs_1.default.inspectHost(config));
    electron_1.ipcMain.handle("ssh.chooseKey", async () => {
        const { dialog } = await Promise.resolve().then(() => __importStar(require("electron")));
        const result = await dialog.showOpenDialog({ title: "Choose SSH private key", defaultPath: path_1.default.join(os_1.default.homedir(), ".ssh"), properties: ["openFile", "showHiddenFiles"] });
        return result.canceled ? null : result.filePaths[0];
    });
    electron_1.ipcMain.handle("ssh.connect", async (_event, config) => {
        const session = new SSHSession();
        const sessionId = config.sessionId || `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        connecting.set(sessionId, session);
        try {
            await session.connect(config, config.cols || 80, config.rows || 30);
        }
        finally {
            connecting.delete(sessionId);
        }
        // Reconnecting a pane in place: retire whatever is still registered under its id
        const stale = exports.sshSessions.get(sessionId);
        if (stale) {
            forwardManager.closeSession(sessionId);
            stale.kill();
        }
        // Register in tracking
        exports.sshSessionIds.add(sessionId);
        exports.sshSessions.set(sessionId, session);
        sshSessionProfiles.set(sessionId, config.id);
        const sessions = getSessions();
        const history = getSessionHistory();
        sessions.set(sessionId, session);
        // Same-id reconnect keeps the pane's earlier output
        history.set(sessionId, history.get(sessionId) ?? (0, terminal_1.loadPersistedHistory)(sessionId));
        const mainWindow = getMainWindow();
        // Wire data/exit — route through display buffer for sentinel stripping during execInTerminal
        const sendToRenderer = (cleaned) => {
            if (mainWindow && !mainWindow.isDestroyed() && cleaned) {
                mainWindow.webContents.send("terminal.incomingData", { id: sessionId, data: cleaned });
            }
        };
        session.onData((data) => {
            const currentHistory = history.get(sessionId) || "";
            if (currentHistory.length < 100000) {
                history.set(sessionId, currentHistory + data);
            }
            else {
                history.set(sessionId, currentHistory.slice(-80000) + data);
            }
            // During execInTerminal: buffer and strip sentinels
            if ((0, terminal_1.bufferIfExecActive)(sessionId, data, sendToRenderer))
                return;
            sendToRenderer(data);
        });
        session.onExit(() => {
            if (exports.sshSessions.get(sessionId) !== session)
                return; // replaced by an in-place reconnect
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send("terminal.exit", { id: sessionId, exitCode: 0 });
                mainWindow.webContents.send("ssh.statusChange", { sessionId, status: "disconnected" });
            }
            forwardManager.closeSession(sessionId);
            sessions.delete(sessionId);
            // History is kept: the pane outlives the drop, an in-place reconnect
            // continues it, and terminal.close clears it.
            exports.sshSessionIds.delete(sessionId);
            exports.sshSessions.delete(sessionId);
            sshSessionProfiles.delete(sessionId);
            applyRememberedForwards(config.id);
        });
        // Save profile
        const profiles = readProfiles();
        const existingIdx = profiles.findIndex((p) => p.id === config.id);
        const savedForwards = existingIdx >= 0 ? profiles[existingIdx].forwards : undefined;
        if (config.saveCredentials || config.name) {
            const profile = {
                id: config.id,
                name: config.name || `${config.username}@${config.host}`,
                host: config.host,
                port: config.port,
                username: config.username,
                authMethod: config.authMethod,
                privateKeyPath: config.privateKeyPath,
                saveCredentials: config.saveCredentials,
                savedPassword: config.saveCredentials ? config.password : undefined,
                savedPassphrase: config.saveCredentials ? config.passphrase : undefined,
                fingerprint: config.fingerprint,
                lastConnected: Date.now(),
                forwards: savedForwards,
            };
            if (existingIdx >= 0)
                profiles[existingIdx] = profile;
            else
                profiles.push(profile);
            writeProfiles(profiles);
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("ssh.statusChange", { sessionId, status: "connected" });
        }
        applyRememberedForwards(config.id);
        return { sessionId };
    });
    electron_1.ipcMain.handle("ssh.forward.add", async (_event, data) => {
        const session = exports.sshSessions.get(data?.sessionId);
        if (!session)
            throw new Error("Not an active SSH session");
        const spec = (0, sshForward_1.validateForwardSpec)(data);
        if (typeof spec === "string")
            throw new Error(spec);
        const record = await forwardManager.add(data.sessionId, session.sshClient, spec, { persist: data.persist });
        if (data.persist && record.status === "active") {
            const saved = (0, sshForward_1.toPersistedSpec)(record);
            updateProfileForwards(data.sessionId, (list) => [...list.filter((f) => !(0, sshForward_1.sameForwardSpec)(f, saved)), saved]);
        }
        return record;
    });
    electron_1.ipcMain.handle("ssh.forward.remove", (_event, data) => {
        const record = forwardManager.list(data?.sessionId).find((f) => f.id === data?.id);
        if (!record)
            return false;
        if (record.persist) {
            const saved = (0, sshForward_1.toPersistedSpec)(record);
            updateProfileForwards(data.sessionId, (list) => list.filter((f) => !(0, sshForward_1.sameForwardSpec)(f, saved)));
        }
        return forwardManager.remove(data.sessionId, data.id);
    });
    electron_1.ipcMain.handle("ssh.forward.list", (_event, sessionId) => forwardManager.list(sessionId));
    electron_1.ipcMain.handle("ssh.testConnection", async (_event, config) => {
        const trust = connections_cjs_1.default.verify(config, readProfiles());
        const client = new ssh2_1.Client();
        const connectConfig = {
            ...trust.options,
            host: config.host,
            port: config.port || 22,
            username: config.username,
            readyTimeout: 10000,
        };
        if (config.authMethod === "password") {
            connectConfig.password = config.password;
        }
        else if (config.authMethod === "key") {
            if (config.privateKeyPath) {
                try {
                    const keyPath = config.privateKeyPath.replace(/^~/, os_1.default.homedir());
                    connectConfig.privateKey = fs_1.default.readFileSync(keyPath);
                }
                catch (e) {
                    return { success: false, error: `Cannot read key file: ${e.message}` };
                }
            }
            if (config.passphrase)
                connectConfig.passphrase = config.passphrase;
        }
        else if (config.authMethod === "agent") {
            connectConfig.agent = process.env.SSH_AUTH_SOCK;
            if (!connectConfig.agent) {
                return { success: false, error: "SSH_AUTH_SOCK not set — SSH agent not available" };
            }
        }
        return new Promise((resolve) => {
            const timeout = setTimeout(() => {
                client.end();
                resolve({ success: false, error: "Connection timed out" });
            }, 10000);
            client.on("ready", () => {
                clearTimeout(timeout);
                client.end();
                resolve({ success: true });
            });
            client.on("error", (err) => {
                clearTimeout(timeout);
                resolve({ success: false, error: trust.error() || err.message });
            });
            client.connect(connectConfig);
        });
    });
    electron_1.ipcMain.handle("ssh.disconnect", (_event, sessionId) => {
        connecting.get(sessionId)?.abandon();
        const session = exports.sshSessions.get(sessionId);
        if (!session)
            return false;
        session.kill();
        return true;
    });
    electron_1.ipcMain.handle("ssh.profiles.read", () => {
        return readProfiles();
    });
    electron_1.ipcMain.handle("ssh.profiles.write", (_event, profiles) => {
        return writeProfiles((0, sshForward_1.preserveProfileForwards)(readProfiles(), profiles));
    });
}
function cleanupAllSSHSessions() {
    for (const sessionId of exports.sshSessions.keys())
        forwardManager.closeSession(sessionId);
    for (const [, session] of exports.sshSessions) {
        try {
            session.kill();
        }
        catch { /* ignore */ }
    }
    exports.sshSessions.clear();
    exports.sshSessionIds.clear();
}
//# sourceMappingURL=ssh.js.map