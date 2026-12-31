/**
 * WebSocket bridge that implements the same window.electron.ipcRenderer interface
 * used by the preload script. When running in a browser (no Electron), this shim
 * is installed so all existing React code works unchanged.
 */

import { StreamCursor, tellOutputMissing } from "./streamCursor";
import { setMode, setSshOnly, setFromApp, setHostName, setKeepsDevices } from "./mode";
import type { TronMode } from "./mode";
import { comeWith, coming, deviceToken, forgetDevice, hasCome, keepToken, loadAgain, onTokenElsewhere, recallDevice, rememberDevice, settlePage, tabPage } from "./page";
import { hearProgram } from "./program";
import { codeInAddress, describeBrowser, waitsBriefly, type Refusal } from "./signIn";
import { onWake, WAKE_ANSWER_MS } from "./wake";
import { onSameComputer } from "../utils/platform";
import { newId } from "../utils/id";
import { memory } from "./memory";

type Listener = (...args: any[]) => void;

interface PendingInvoke {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const stream = new StreamCursor();
let pageHidden = false;

/** Somebody has to sign in before this page can be used. */
export interface Door {
  /** What the computer calls itself. */
  host: string;
  needs: "code" | "password";
  /** Tron runs there with its settings, and not only its server. */
  app: boolean;
  /** What was typed is on its way. */
  trying?: boolean;
  refusal?: Refusal;
}
let door: Door | null = null;
const doorWatchers = new Set<() => void>();
/** What the server asked for when this socket opened. Null where nobody has to sign in. */
let asked: Door | null = null;
/** Typed, or in the address. It is sent once. */
let entered = "";
/** What went with the last sign-in. After a short wait it goes once more. */
let sent = "";
let sentAgain = false;
/** The token this socket signed in with. */
let offered = "";
/** The socket that has signed in. */
let introduced: WebSocket | null = null;
/** Each load of the page is another visit, which tells a tab from its copy. */
const visit = newId();

/** Null while this page may be used, or before the server has said. */
export const theDoor = () => door;
export function watchDoor(watcher: () => void) {
  doorWatchers.add(watcher);
  return () => void doorWatchers.delete(watcher);
}
function setDoor(next: Door | null) {
  door = next;
  doorWatchers.forEach((watcher) => watcher());
}

/** Tries a code or a password. What comes of it shows at the door. */
export function signIn(typed: string) {
  if (!door || door.trying) return;
  entered = typed;
  sentAgain = false;
  setDoor({ ...door, trying: true, refusal: undefined });
  connect();
}
let connectedSince = 0;
export function linkDetails() {
  return { connectedSince, attempts: reconnectAttempts };
}
export function reconnectNow() {
  if (isServerConnected()) {
    ping();
    return;
  }
  if (!ws || ws.readyState >= WebSocket.CLOSING) connect();
}
let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let lastRx = 0;
let pingAt = 0;
/** What was still to be sent at the last look. While it gets less the connection works, however late the answer is. */
let unsent = 0;
let retryMs = 500;
let latestRtt: number | null = null;
const latencyListeners = new Set<() => void>();
export const networkLatency = () => latestRtt;
export function watchLatency(cb: () => void) {
  latencyListeners.add(cb);
  return () => {
    latencyListeners.delete(cb);
  };
}
function measure(value: number | null) {
  latestRtt = value;
  latencyListeners.forEach((cb) => cb());
}
function ping() {
  if (ws?.readyState !== WebSocket.OPEN || pingAt) return;
  pingAt = performance.now();
  ws.send('{"type":"ping"}');
}

let connected = false;
let connectionFailed = false;
let reconnectAttempts = 0;
const MAX_RECONNECT_BEFORE_FAIL = 3;

// Observable connection state for UI
let _connectionListeners = new Set<(connected: boolean) => void>();
/** Subscribe to connection state changes. Returns unsubscribe function. */
export function onConnectionChange(
  cb: (connected: boolean) => void,
): () => void {
  _connectionListeners.add(cb);
  // Immediately notify current state
  cb(connected && !connectionFailed);
  return () => {
    _connectionListeners.delete(cb);
  };
}
export function isServerConnected(): boolean {
  return connected && !connectionFailed && ws?.readyState === WebSocket.OPEN;
}
function _notifyConnectionChange() {
  const state = connected && !connectionFailed;
  for (const cb of _connectionListeners) cb(state);
}
const pendingInvokes = new Map<string, PendingInvoke>();
const eventListeners = new Map<string, Set<Listener>>();
const messageQueue: string[] = [];

// Server reconnection callback — fires when WS reconnects after server restart
let _onServerReconnect: (() => void) | null = null;
/** Register a callback that fires when the server reconnects after being down. */
export function onServerReconnect(cb: () => void) {
  _onServerReconnect = cb;
}

// Promise that resolves once we know the deployment mode
let _modeResolve: ((mode: TronMode) => void) | null = null;
export const modeReady: Promise<TronMode> = new Promise((resolve) => {
  _modeResolve = resolve;
});
let modeResolved = false;

/** Get or create a persistent client token so the server can identify us across reconnects. */
function getClientToken(): string {
  const key = "tron_client_token";
  if (!memory.get(key)) memory.set(key, newId());
  return memory.get(key)!;
}

/** The old id goes along: servers before 1.13 and those without signing in know a browser by it. */
function getWsUrl(): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const token = getClientToken();
  return `${proto}//${location.host}/ws?v=2&token=${encodeURIComponent(token)}${stream.query()}`;
}

/** Signs in with what there is: a token, a code, or nothing where nobody has to. */
function introduce(socket: WebSocket) {
  introduced = socket;
  const code = (sent = entered);
  entered = "";
  offered = deviceToken();
  // A password is not kept anywhere.
  const newToken = (code ? comeWith(door?.needs === "password" ? "" : code) : coming())?.token;
  const page = tabPage() || undefined;
  socket.send(JSON.stringify({ type: "signin", token: offered || undefined, newToken, code: code || undefined, page, visit, isNew: !modeResolved, device: describeBrowser(navigator) }));
}
/** Whether there is something to sign in with. */
const hasPass = () => !!(deviceToken() || coming() || entered);

/** The server says what it needs. Whoever has that has given it already. */
function hearNeeds(socket: WebSocket, { host = "", needs = null, app = false }: { host?: string; needs?: Door["needs"] | null; app?: boolean }) {
  const next = (asked = needs ? { host, needs, app } : null);
  if (introduced === socket) return;
  if (!next || deviceToken() || coming()) return introduce(socket);
  // Also with a code: the one in the address of an icon has long run out when somebody opens it later.
  void recallDevice().then(() => {
    if (ws !== socket || introduced === socket) return;
    if (hasPass()) introduce(socket);
    else turnBack(next);
  });
}

/** Back to the door, without a socket. A page that was in use loads again, so that nothing of it stays on the screen. */
function turnBack(next: Door) {
  drop();
  connected = false;
  _notifyConnectionChange();
  setDoor(next);
}

/** Lets go of the socket without waiting for the other end. */
function drop() {
  if (!ws) return;
  ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
  try {
    ws.close();
  } catch {
    /* already dead */
  }
  ws = null;
}

function refused(at: Door, refusal: Refusal) {
  if (waitsBriefly(refusal) && !sentAgain) {
    sentAgain = true;
    drop();
    entered = sent;
    return void (reconnectTimer = setTimeout(connect, refusal.wait * 1000));
  }
  if (refusal.why !== "slow") hasCome();
  if (refusal.why !== "removed") return turnBack({ ...at, refusal: { ...refusal, until: Date.now() + (refusal.wait ?? 0) * 1000 } });
  // Another tab may have signed in since.
  if (deviceToken() !== offered) {
    drop();
    return connect();
  }
  forgetDevice();
  turnBack(at);
}

function connect() {
  if (pageHidden || (door && !door.trying) || (ws && ws.readyState <= WebSocket.OPEN)) return;
  clearTimeout(reconnectTimer);
  const socket = (ws = new WebSocket(getWsUrl()));
  lastRx = Date.now();
  pingAt = 0;

  ws.onopen = () => {
    if (ws !== socket) return;
    lastRx = Date.now();
    // A code from the address waits, for this device may be known without it.
    if (deviceToken() || coming() || (entered && door)) introduce(socket);
  };

  ws.onmessage = (event) => {
    if (ws !== socket) return;
    if (connected) lastRx = Date.now();
    let msg: any;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (msg.type === "pong") {
      if (pingAt) measure(Math.round(performance.now() - pingAt));
      pingAt = 0;
      return;
    }
    if (msg.type === "signin") return hearNeeds(socket, msg);
    if (msg.type === "refused" && asked) return refused(asked, msg);
    if (msg.type === "mode") {
      if (connected) return;
      if (msg.token) keepToken(msg.token);
      sent = "";
      hasCome();
      if (!modeResolved && asked) rememberDevice();
      if (!settlePage(msg.page)) return loadAgain();
      setKeepsDevices(!!msg.devices);
      hearProgram(msg.program);
      if (door) setDoor(null);
      lastRx = Date.now();
      const isMissing = stream.start(msg.stream);
      connectedSince = Date.now();
      connected = true;
      ping();
      connectionFailed = false;
      reconnectAttempts = 0;
      _notifyConnectionChange();
      console.log("[WS Bridge] Connected");
      // Flush queued messages
      while (messageQueue.length > 0) {
        ws!.send(messageQueue.shift()!);
      }
      retryMs = 500;
      // Server tells us its deployment mode and access restrictions
      const mode = msg.mode as TronMode;
      setMode(mode);
      setSshOnly(!!msg.sshOnly);
      setHostName(msg.host);
      setFromApp(!!msg.app);
      for (const channel of (msg.early ?? []) as string[]) keepEarly(channel, undefined, answerTo(`early:${channel}`));
      if (!modeResolved && _modeResolve) {
        modeResolved = true;
        _modeResolve(mode);
      }
      if (_onServerReconnect) {
        // Server reconnected after being down — re-attach sessions
        console.log(
          "[WS Bridge] Server reconnected, triggering session re-attach",
        );
        _onServerReconnect();
      }
      if (isMissing) tellOutputMissing(null);
      return;
    }

    if (msg.type === "invoke-response") {
      const pending = pendingInvokes.get(msg.id);
      if (pending) {
        pendingInvokes.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.error) {
          pending.reject(new Error(msg.error));
        } else {
          pending.resolve(msg.result);
        }
      }
    } else if (msg.type === "event" && stream.accept(msg.seq)) {
      const listeners = eventListeners.get(msg.channel);
      if (!listeners?.size) return outdate(msg.channel);
      for (const fn of listeners) fn(msg.data);
    }
  };

  ws.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    if (door) return setDoor({ ...door, trying: false, refusal: { why: "away" } });
    // Nobody knows whether the code has arrived.
    if (!connected) entered ||= sent;
    connected = false;
    measure(null);
    connectionFailed = ++reconnectAttempts >= MAX_RECONNECT_BEFORE_FAIL;
    rejectPendingInvokes();
    _notifyConnectionChange();
    if (!pageHidden)
      reconnectTimer = setTimeout(
        connect,
        retryMs * (0.85 + Math.random() * 0.3),
      );
    retryMs = Math.min(5000, retryMs * 2);
  };

  ws.onerror = () => {
    // onclose will fire after this
  };
}

/** Nobody knows anything about what was asked. */
export class NoAnswer extends Error {}

/** Settles as soon as the computer can be reached. */
export const reached = () =>
  new Promise<void>((resolve) => {
    const look = () => {
      if (!isServerConnected()) return;
      _connectionListeners.delete(look);
      resolve();
    };
    _connectionListeners.add(look);
    look();
  });

function rejectPendingInvokes() {
  for (const pending of pendingInvokes.values()) {
    clearTimeout(pending.timer);
    pending.reject(new NoAnswer("The connection was interrupted. Look at the terminal before you try again."));
  }
  pendingInvokes.clear();
  messageQueue.length = 0;
}

function sendRaw(data: string) {
  if (connected && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(data);
  } else {
    if (!modeResolved && messageQueue.length < 256) messageQueue.push(data);
  }
}

/** Answers that are here before anybody has asked, or on their way. Each one is for the first who does, while it is new. */
const early = new Map<string, Promise<unknown>>();
const NEW_MS = 5_000;
const keyOf = (channel: string, data?: unknown) => `${channel} ${JSON.stringify(data) ?? ""}`;
function keepEarly(channel: string, data: unknown, answer: Promise<unknown>) {
  const key = keyOf(channel, data);
  const drop = () => early.get(key) === answer && early.delete(key);
  early.set(key, answer);
  answer.then(() => setTimeout(drop, NEW_MS), drop);
}
function takeEarly(channel: string, data: unknown) {
  const key = keyOf(channel, data);
  const answer = early.get(key);
  early.delete(key);
  return answer;
}
/** Something has changed before anybody was there to hear of it. */
function outdate(channel: string) {
  const about = channel.replace(/Changed$/, "");
  for (const key of [...early.keys()]) if (key.startsWith(about)) early.delete(key);
}
/** Asks now what somebody will want to know in a moment. */
export const askEarly = (channel: string, data: unknown) => keepEarly(channel, data, invoke(channel, data));

function invoke(channel: string, data?: any): Promise<any> {
  const ready = early.size ? takeEarly(channel, data) : undefined;
  if (ready) return ready;
  if (
    connectionFailed ||
    (modeResolved && !isServerConnected()) ||
    (!connected && messageQueue.length >= 256)
  ) {
    return Promise.reject(new NoAnswer("The computer with Tron cannot be reached right now."));
  }
  const id = newId();
  const answer = answerTo(id);
  sendRaw(JSON.stringify({ type: "invoke", id, channel, data }));
  return answer;
}

/** The answer that comes with this id. */
const answerTo = (id: string) =>
  new Promise<unknown>((resolve, reject) => {
    // 120s for long-running commands (docker build, npm install, etc.)
    // Short timeout caused premature failures for legitimate operations.
    const timer = setTimeout(() => {
      pendingInvokes.delete(id);
      const queued = messageQueue.findIndex((raw) => JSON.parse(raw).id === id);
      if (queued >= 0) messageQueue.splice(queued, 1);
      reject(new NoAnswer("The computer with Tron did not answer."));
    }, 120000);
    pendingInvokes.set(id, { resolve, reject, timer });
  });

function send(channel: string, data: any) {
  if (!isServerConnected()) return; // Never replay stale terminal input after reconnect.
  sendRaw(JSON.stringify({ type: "send", channel, data }));
}

function on(channel: string, func: Listener): () => void {
  if (!eventListeners.has(channel)) {
    eventListeners.set(channel, new Set());
  }
  eventListeners.get(channel)!.add(func);
  return () => {
    eventListeners.get(channel)?.delete(func);
  };
}

function once(channel: string, func: Listener) {
  const wrapper: Listener = (...args) => {
    eventListeners.get(channel)?.delete(wrapper);
    func(...args);
  };
  on(channel, wrapper);
}

function removeListener(channel: string, func: Listener) {
  eventListeners.get(channel)?.delete(func);
}

/**
 * Call this before createRoot(). If window.electron already exists (Electron mode),
 * this is a no-op. Otherwise, installs the WebSocket shim.
 */
export function initWebSocketBridge() {
  if ((window as any).electron) {
    console.log("[WS Bridge] Electron detected, skipping shim");
    return;
  }

  console.log("[WS Bridge] No Electron detected, installing WebSocket shim");
  const codeFromAddress = () => {
    const code = codeInAddress(location.hash);
    // Nobody should find it in the history, or copy it along with the address.
    if (code) history.replaceState(history.state, "", location.pathname + location.search);
    return code;
  };
  entered = codeFromAddress() || (coming()?.code ?? "");
  window.addEventListener("hashchange", () => {
    const code = codeFromAddress();
    if (code) signIn(code);
  });
  onTokenElsewhere(() => door && !door.trying && signIn(""));
  connect();

  /** Tear down the current WS (null handlers, close) and reject orphaned invokes. */
  function forceReconnect(logMsg: string) {
    clearTimeout(reconnectTimer);
    console.log(logMsg);
    connected = false;
    connectionFailed = false;
    measure(null);
    _notifyConnectionChange();
    drop();
    if (door?.trying) setDoor({ ...door, trying: false, refusal: { why: "away" } });
    // Reject pending invokes — their responses would go to the dead WS
    rejectPendingInvokes();
    connect();
  }

  window.addEventListener("pagehide", () => {
    pageHidden = true;
    forceReconnect("[WS Bridge] Suspending page");
  });
  window.addEventListener("pageshow", (event) => {
    pageHidden = false;
    if (event.persisted) {
      forceReconnect("[WS Bridge] Page restored from bfcache, reconnecting...");
    }
  });

  // Probe on resume. A healthy socket keeps its PTYs, subscriptions and
  // in-flight requests, even if the tab was in the background for a while.
  const check = () => {
    if (document.hidden) return;
    if (ws?.readyState === WebSocket.OPEN && connected) {
      const isSending = ws.bufferedAmount < unsent;
      unsent = ws.bufferedAmount;
      if (pingAt && performance.now() - pingAt > 12000 && !isSending) {
        if (Date.now() - lastRx > 12000)
          return forceReconnect("[WS Bridge] Heartbeat expired");
        pingAt = 0; // Other output arrived but a proxy or older host omitted a pong.
      }
      ping();
    } else if (
      ws &&
      ws.readyState <= WebSocket.OPEN &&
      Date.now() - lastRx > 15000
    ) {
      forceReconnect("[WS Bridge] Connection timed out");
    }
  };
  setInterval(check, 5000);
  document.addEventListener("visibilitychange", check);
  // After sleep a socket can look open and be gone. What it missed comes from the journal.
  onWake(() => {
    const socket = ws;
    if (!connected || !socket) return reconnectNow();
    const asked = Date.now();
    pingAt = 0;
    ping();
    setTimeout(() => {
      if (ws === socket && connected && lastRx < asked) forceReconnect("[WS Bridge] No answer after waking up");
    }, WAKE_ANSWER_MS);
  });
  window.addEventListener("offline", () =>
    forceReconnect("[WS Bridge] Network unavailable"),
  );

  (window as any).electron = {
    ipcRenderer: {
      invoke,
      send,
      on,
      once,
      removeListener,
      // Typed helpers matching preload.ts
      checkCommand: (command: string) =>
        invoke("terminal.checkCommand", command),
      getCwd: (sessionId: string) => invoke("terminal.getCwd", sessionId),
      getCompletions: (prefix: string, cwd?: string, sessionId?: string) =>
        invoke("terminal.getCompletions", { prefix, cwd, sessionId }),
      getHistory: (sessionId: string) =>
        invoke("terminal.getHistory", sessionId),
      scanCommands: () => invoke("terminal.scanCommands") as Promise<string[]>,
      getShellHistory: () =>
        invoke("terminal.getShellHistory") as Promise<string[]>,
      testAIConnection: (config: {
        provider: string;
        model: string;
        apiKey?: string;
        baseUrl?: string;
      }) => invoke("ai.testConnection", config),
      fetchModels: (config: {
        provider: string;
        baseUrl?: string;
        apiKey?: string;
      }) => invoke("ai.getModels", config) as Promise<any[]>,
      fetchModelCapabilities: (config: {
        provider: string;
        modelName: string;
        baseUrl?: string;
        apiKey?: string;
      }) => invoke("ai.getModelCapabilities", config) as Promise<string[]>,
      getSystemInfo: (sessionId?: string) =>
        invoke("terminal.getSystemInfo", sessionId) as Promise<{
          platform: string;
          arch: string;
          shell: string;
          release: string;
          consoleBuild?: number;
        }>,
      execInTerminal: (sessionId: string, command: string) =>
        invoke("terminal.execInTerminal", { sessionId, command }),
      // Config
      readConfig: () =>
        invoke("config.read") as Promise<Record<string, unknown> | null>,
      writeConfig: (data: Record<string, unknown>) =>
        invoke("config.write", data) as Promise<boolean>,
      changeConfig: (fields: Record<string, unknown>) =>
        invoke("config.change", fields) as Promise<boolean>,
      // Session persistence
      readSessions: () =>
        invoke("sessions.read") as Promise<Record<string, unknown> | null>,
      writeSessions: (data: Record<string, unknown>) =>
        invoke("sessions.write", data) as Promise<boolean>,
      getSystemPaths: () =>
        invoke("config.getSystemPaths") as Promise<Record<string, string>>,
      // Browsers only show the clipboard to safe pages. The server reads the one of its own computer, which is no use on another.
      ...(onSameComputer() && {
        clipboardReadText: () => invoke("clipboard.readText") as Promise<string>,
        readClipboardImage: () => invoke("clipboard.readImage") as Promise<string | null>,
      }),
      // System
      selectFolder: (_defaultPath?: string) =>
        Promise.resolve(null) as Promise<string | null>,
      openExternal: (url: string) =>
        window.open(url, "_blank") as unknown as Promise<void>,
      openPath: (_filePath: string) => Promise.resolve("") as Promise<string>,
      showItemInFolder: (_filePath: string) => Promise.resolve("") as Promise<string>,
      flushStorage: () => Promise.resolve() as Promise<void>,
      saveSessionLog: (data: {
        sessionId: string;
        session: Record<string, unknown>;
        interactions: unknown[];
        agentThread: unknown[];
        contextSummary?: string;
      }) =>
        invoke("log.saveSessionLog", data) as Promise<{
          success: boolean;
          logId?: string;
          filePath?: string;
          error?: string;
        }>,
      // SSH
      testSSHConnection: (config: any) =>
        invoke("ssh.testConnection", config) as Promise<{
          success: boolean;
          error?: string;
        }>,
      disconnectSSH: (sessionId: string) =>
        invoke("ssh.disconnect", sessionId) as Promise<boolean>,
      readSSHProfiles: () => invoke("ssh.profiles.read") as Promise<any[]>,
      writeSSHProfiles: (profiles: any[]) =>
        invoke("ssh.profiles.write", profiles) as Promise<boolean>,
      readRemoteProfiles: () =>
        invoke("remote.profiles.read") as Promise<any[]>,
      writeRemoteProfiles: (profiles: any[]) =>
        invoke("remote.profiles.write", profiles) as Promise<boolean>,
      // Terminal history stats
      getPersistedHistoryStats: () =>
        invoke("terminal.history.getStats") as Promise<{
          fileCount: number;
          totalBytes: number;
        }>,
      clearAllPersistedHistory: () =>
        invoke("terminal.history.clearAll") as Promise<{
          deletedCount: number;
        }>,
      // Sync Tabs
      readSyncTabs: () => invoke("savedTabs.read") as Promise<any[]>,
      writeSyncTabs: (tabs: any[]) =>
        invoke("savedTabs.write", tabs) as Promise<boolean>,
    },
  };
}
