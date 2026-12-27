import type { Away } from "../../shared/folderAway.cjs";

// --- AI Types ---

export type AIProvider = "ollama" | "lmstudio" | "openai" | "anthropic" | "gemini" | "deepseek" | "kimi" | "qwen" | "glm" | "minimax" | "openai-compat" | "anthropic-compat" | "claude-code" | "codex-cli";

export interface AIConfig {
  provider: AIProvider;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  contextWindow?: number; // Max context chars, default 16000
  maxAgentSteps?: number; // Max agent loop iterations, default 100
  favoritedModels?: string[]; // Array of explicitly starred model strings
  /** claude-code: permission mode; codex-cli: sandbox mode (see cliAgent/providers.ts). */
  cliMode?: string;
}

export interface AIModel {
  name: string;
  provider: AIProvider;
  capabilities?: string[];
}

export interface AgentResult {
  success: boolean;
  message: string;
  type?: string;
  payload?: any;
}

export interface AgentStep {
  step: string;
  output: string;
  payload?: any;
}

/** A single item on the agent's plan list (todo_write tool). */
export interface AgentTodo {
  /** Plan-tense description, shown to the user. */
  content: string;
  /** Lifecycle: pending → in_progress → completed. */
  status: "pending" | "in_progress" | "completed";
}

/** The Claude Code / Codex conversation a pane continues on follow-ups. */
export interface CliSession {
  provider: string;
  id: string;
  /** Folder it was started in — Claude keeps transcripts per project folder,
   *  so it can't be resumed from another one. */
  cwd?: string;
}

export interface AttachedImage {
  base64: string;      // raw base64 data (no data: prefix)
  mediaType: string;   // image/jpeg, image/png, image/webp, image/gif
  name: string;        // original filename
  /** In pixels. Missing in conversations from before 1.14. */
  width?: number;
  height?: number;
  /** On a device: the app has the picture itself under this name, see services/conversationPictures.ts. */
  at?: string;
}

// --- AI Behavior Types ---

export interface AIBehavior {
  ghostText: boolean;      // AI ghost text suggestions (default: true)
  agentsComeBack: boolean; // Claude Code and Codex go on with their conversation after a restart (default: true)
  staysAwake: boolean;     // The computer does not fall asleep while an agent works (default: true)
  autoDetect: boolean;     // Auto-detect input mode (default: true)
  adviceMode: boolean;     // Advice mode available (default: true)
  aiTabTitles: boolean;    // AI-generated tab titles (default: true)
  inputHints: boolean;     // Show mode/shortcut hints (default: true)
}

// --- Config Types ---

/** The colour of a machine's line. */
export type LineColour = "green" | "blue" | "pink" | "orange" | "teal" | "sky" | "slate" | "red";

export interface HotkeyMap {
  /** Shows and hides Tron from any program. Empty until somebody chooses keys. */
  summon: string;
  openSettings: string;
  toggleOverlay: string;
  stopAgent: string;
  clearTerminal: string;
  find: string;
  clearAgent: string;
  cycleMode: string;
  forceAgent: string;
  forceCommand: string;
  newTab: string;
  closeTab: string;
  bringBack: string;
  splitHorizontal: string;
  splitVertical: string;
  splitWith: string;
  commandPalette: string;
  focusPaneLeft: string;
  focusPaneRight: string;
  focusPaneUp: string;
  focusPaneDown: string;
  switchTab1: string;
  switchTab2: string;
  switchTab3: string;
  switchTab4: string;
  switchTab5: string;
  switchTab6: string;
  switchTab7: string;
  switchTab8: string;
  switchTab9: string;
  switchTabLast: string;
  tabSearch: string;
  tabWheel: string;
  goToBox: string;
  togglePanelChrome: string;
  jumpPrevCommand: string;
  jumpNextCommand: string;
  maximizePane: string;
  toggleSidebar: string;
  bigger: string;
  smaller: string;
  normalSize: string;
  overview: string;
  nextCalling: string;
  pointAt: string;
  [key: string]: string;
}

export interface WebServerConfig {
  enabled: boolean;  // default: false on a new install
  port: number;      // default: 3888
  expose: boolean;   // default: true — bind 0.0.0.0 (network) vs 127.0.0.1 (localhost only)
  /** With the certificate that Tailscale has for this computer. */
  https?: boolean;
  /** The computer does not fall asleep while devices can come and it has power (default: false). */
  staysAwake?: boolean;
  /** Knows that every device has to sign in since 1.13. */
  signInTold?: boolean;
}

export interface TronConfig {
  ai?: AIConfig;
  /** `lent`: a device has it from the app on the computer, see shared/lent.cjs. */
  providerConfigs?: Record<string, { model?: string; apiKey?: string; baseUrl?: string; cliMode?: string; lent?: boolean }>;
  theme?: string;
  configured?: boolean;
  tutorialCompleted?: boolean;
  hotkeys?: HotkeyMap;
  aiBehavior?: AIBehavior;
  webServer?: WebServerConfig;
  /** Shells on other computers go on when the connection is gone, unless this is off. */
  keepRemoteShells?: boolean;
  /** The version that was open last, to say once what a newer one brought. */
  lastVersion?: string;
  /** After a push Tron asks GitHub how the checks go, with the person's own `gh` (default on). */
  followChecks?: boolean;
  /** OS notifications while the window is unfocused (default on). */
  desktopNotifications?: boolean;
  /** Line colour per machine, keyed by `machineKey`. */
  machineColours?: Record<string, LineColour>;
  hideSidebar?: boolean;
  /** How big everything in the window is, 1 as designed. In a browser its own zoom does this. */
  size?: number;
  /** Without the box, typing goes straight to the terminal. */
  hidePanelInput?: boolean;
  /** Keeps the box next to programs that have a place to type of their own. */
  boxStays?: boolean;
}

/**
 * What an approval is about: a shell command, in the terminal or beside it, the end of what runs there, a file change,
 * keys for a running program, a plan, or another tool.
 */
export type ApprovalKind = "command" | "beside" | "stop" | "file" | "keys" | "plan" | "tool" | "use";

// --- SSH Types ---

export type SSHAuthMethod = "password" | "key" | "agent";

export interface SSHConnectionConfig {
  id: string;
  name: string;
  host: string;
  port: number;          // default 22
  username: string;
  authMethod: SSHAuthMethod;
  privateKeyPath?: string;
  password?: string;     // transient — only passed for connect, not persisted in plain text
  passphrase?: string;   // transient — for key passphrase
  saveCredentials?: boolean; // whether to persist password/passphrase
  fingerprint?: string;      // cached host key fingerprint
  lastConnected?: number;
  forwards?: PortForwardSpec[]; // re-applied on every connect
  isNew?: boolean;           // a session that was not there before
  colour?: LineColour;       // that it has in the app, on a device
}

export type SSHConnectionStatus = "connected" | "disconnected" | "connecting" | "reconnecting";

/** local = -L (local listener → remote target), remote = -R, dynamic = -D (SOCKS5). */
export type PortForwardType = "local" | "remote" | "dynamic";

export interface PortForwardSpec {
  type: PortForwardType;
  localPort?: number;
  remoteHost?: string;
  remotePort?: number;
}

export interface PortForward {
  id: string;
  type: PortForwardType;
  localHost: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  status: "active" | "error";
  error?: string;
  persist?: boolean;
}

// --- Remote Server Types ---

export interface RemoteServerProfile {
  id: string;
  name: string;
  url: string;          // e.g. http://192.168.1.10:3888
  lastConnected?: number;
  /** Given by that computer when it let this one in. Kept encrypted. */
  deviceToken?: string;
}

// --- Terminal & Layout Types ---

export interface AppMachine {
  key: string;
  name: string;
  colour: LineColour;
}

/** One of two agents that try the same request, each in a copy of the project. */
export interface Attempt {
  /** Both have the same. */
  id: string;
  /** The session that they were asked for in. */
  of: string;
  /** The first or the second of them. */
  side: number;
  agent: "Claude Code" | "Codex";
  request: string;
  /** The folder of its copy. */
  copy: string;
  /** When it got the request, and when it was through with it. */
  toldAt?: number;
  doneAt?: number;
  /** It does not take the request. Somebody has to look what it waits for. */
  isStuck?: boolean;
  /** It ended before it had finished, with Tron for example. */
  isCut?: boolean;
}

export interface TerminalSession {
  id: string; // PTY Session ID
  title: string;
  titleLocked?: boolean; // true once agent or user has set a meaningful title (survives refresh)
  cwd?: string;
  aiConfig?: AIConfig;
  dirty?: boolean; // true once user has entered commands
  contextSummary?: string; // Auto-generated summary of older context
  contextSummarySourceLength?: number; // Length of the original text that was summarized
  sshProfileId?: string;  // If set, this is a remote SSH session
  remoteUrl?: string;     // If set, this session is on a remote Tron server
  /** The app on the computer has this session, and this page is a screen of it. */
  inApp?: {
    /** The other computer that it is on, where the app is connected over SSH. */
    machine?: AppMachine;
    /** This page had the app make it, and closes it there too. */
    isMadeHere?: boolean;
  };
  /** In the app: the device that it was begun on, until somebody opens it here. */
  from?: { id: string; name: string; kind: string };
  attempt?: Attempt;
  reconnected?: boolean; // true if session was reconnected to an existing PTY (page refresh)
  /** On a page of a browser: it is there already, and its shell is still on the way. What is typed waits for it. */
  isStarting?: boolean;
  /** Exit code of a shell that died mid-session — pane shows a restart overlay. Cleared on restart. */
  exited?: number | null;
  /** Why no shell has started there. `exited` is set as well. */
  noShell?: { /** What was to begin with it. */ of?: string } & ({ why: "failed"; text: string } | ({ why: "away" } & Away));
  /** Restored SSH/remote pane whose backend couldn't be reached. It keeps its last
   *  output and retries in the background; `manualOnly` (e.g. bad credentials) stops auto-retry. */
  disconnected?: {
    /** The shell there does not need the connection, and what runs in it goes on. */
    goesOn?: boolean;
    error?: string;
    connecting?: boolean;
    manualOnly?: boolean;
    /** Trying again cannot help: it takes a password, a passphrase or a look at the key. */
    signIn?: boolean;
    /** When the next automatic attempt is due. */
    retryAt?: number;
  } | null;
  /** Saved terminal history to restore when loading a saved tab. Written to xterm on mount. */
  pendingHistory?: string;
  interactions?: {
    role: "user" | "agent";
    content: string;
    timestamp: number;
  }[];
}

export type SplitDirection = "horizontal" | "vertical";

export type LayoutNode =
  | { type: "leaf"; sessionId: string; contentType?: "terminal" | "settings" | "ssh-connect" | "browser" | "editor"; url?: string; editorPath?: string; sourceSessionId?: string; /** The machine a file is on. */ machine?: string }
  | {
    type: "split";
    direction: SplitDirection;
    children: LayoutNode[];
    sizes: number[];
  };

export interface Tab {
  id: string;
  title: string;
  titleLocked?: boolean; // true once user or agent has set a meaningful title — blocks all auto-renames
  root: LayoutNode;
  activeSessionId: string | null; // Which session is active in this tab
  /** When set, this pane fills the whole tab; siblings stay mounted but collapsed. */
  maximizedSessionId?: string | null;
  /** The session whose agent has opened this one. */
  openedBy?: string;
}

export interface TerminalState {
  tabs: Tab[];
  activeTabId: string;
  sessions: Map<string, TerminalSession>;
}

/** A self-contained snapshot of a tab's state, saved for cross-device restore. */
export interface SyncTab {
  id: string;
  name: string;
  savedAt: number;
  tab: {
    title: string;
    titleLocked?: boolean;
    root: LayoutNode;
  };
  sessions: Record<string, {
    title: string;
    cwd?: string;
    aiConfig?: AIConfig;
    interactions?: { role: "user" | "agent"; content: string; timestamp: number }[];
    contextSummary?: string;
    contextSummarySourceLength?: number;
    sshProfileId?: string;
    remoteUrl?: string;
    terminalHistory?: string;
  }>;
  agentState: Record<string, {
    agentThread: AgentStep[];
    draftInput?: string;
    thinkingEnabled?: boolean;
    scrollPosition?: number;
  }>;
}
