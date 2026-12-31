// IPC Channel Constants — single source of truth for renderer code.
// Electron main process handlers use matching string literals.

export const IPC = {
  // Terminal — invoke (request/response)
  TERMINAL_CREATE: "terminal.create",
  TERMINAL_SESSION_EXISTS: "terminal.sessionExists",
  TERMINAL_FOREGROUND: "terminal.foreground",
  TERMINAL_AT_PROMPT: "terminal.atPrompt",
  TERMINAL_CHECK_COMMAND: "terminal.checkCommand",
  TERMINAL_EXEC: "terminal.exec",
  TERMINAL_GET_CWD: "terminal.getCwd",
  TERMINAL_GET_COMPLETIONS: "terminal.getCompletions",
  TERMINAL_GET_HISTORY: "terminal.getHistory",
  TERMINAL_GET_PICTURE: "terminal.getPicture",
  TERMINAL_GET_MISSED: "terminal.getMissed",
  TERMINAL_SCAN_COMMANDS: "terminal.scanCommands",
  TERMINAL_EXEC_IN_TERMINAL: "terminal.execInTerminal",

  // Terminal — send (fire-and-forget)
  TERMINAL_WRITE: "terminal.write",
  TERMINAL_RESIZE: "terminal.resize",
  TERMINAL_DRAWN: "terminal.drawn",
  TERMINAL_CLOSE: "terminal.close",
  TERMINAL_READ_HISTORY: "terminal.readHistory",
  TERMINAL_SAID: "terminal.said",
  TERMINAL_LAST_SAID: "terminal.lastSaid",
  TERMINAL_LIMIT: "terminal.limit",
  TERMINAL_GO_ON: "terminal.goOn",
  TERMINAL_WAITING: "terminal.waiting",
  TERMINAL_WAITING_CHANGED: "terminal.waitingChanged",
  TERMINAL_SAID_PICTURE: "terminal.saidPicture",
  TERMINAL_AGENT_WORDS: "terminal.agentWords",
  TERMINAL_CONVERSATIONS: "terminal.conversations",
  TERMINAL_PROJECTS: "terminal.projects",
  TERMINAL_PAST_SAID: "terminal.pastSaid",
  TERMINAL_CLEAR_HISTORY: "terminal.clearHistory",
  TERMINAL_GET_SYSTEM_INFO: "terminal.getSystemInfo",

  // File — invoke
  FILE_WRITE: "file.writeFile",
  FILE_READ: "file.readFile",
  FILE_EDIT: "file.editFile",
  FILE_LIST: "file.listDir",
  FILE_SEARCH: "file.searchDir",
  FILE_FOLLOW: "file.follow",
  FILE_NAMED: "file.named",

  // Terminal — main→renderer events
  TERMINAL_INCOMING_DATA: "terminal.incomingData",
  TERMINAL_EXIT: "terminal.exit",

  // System — invoke
  SYSTEM_SELECT_FOLDER: "system.selectFolder",
  SHELL_OPEN_EXTERNAL: "shell.openExternal",
  BROWSER_PROBE: "browser.probe",
  /** A page that a program shows to its own computer only, for the device that asks. */
  PORTS_OPEN: "ports.open",
  SHELL_OPEN_PATH: "shell.openPath",
  SHELL_SHOW_ITEM: "shell.showItemInFolder",

  // What people wrote down for agents — invoke
  RULES_READ: "rules.read",
  PROJECT_FILES: "project.files",

  // Tools (MCP) — invoke, and an event when what is there changed
  MCP_LIST: "mcp.list",
  MCP_SWITCH: "mcp.switch",
  MCP_ADD: "mcp.add",
  MCP_REMOVE: "mcp.remove",
  MCP_RETRY: "mcp.retry",
  MCP_SIGN_IN: "mcp.signIn",
  MCP_SIGN_OUT: "mcp.signOut",
  MCP_TOOLS: "mcp.tools",
  MCP_DESCRIBE: "mcp.describe",
  MCP_CALL: "mcp.call",
  MCP_RESULT: "mcp.result",
  MCP_CANCEL: "mcp.cancel",
  MCP_CHANGED: "mcp.changed",

  // Log — invoke
  LOG_SAVE_SESSION: "log.saveSessionLog",

  // AI — invoke
  AI_TEST_CONNECTION: "ai.testConnection",
  AGENT_FIND_RESUME_SESSION: "agent.findResumeSession",

  // CLI agent backends (Claude Code / Codex) — invoke
  CLI_AGENT_DETECT: "cliAgent.detect",
  CLI_AGENT_MODELS: "cliAgent.models",
  CLI_AGENT_START: "cliAgent.start",
  CLI_AGENT_RESPOND: "cliAgent.respond",
  CLI_AGENT_STOP: "cliAgent.stop",
  CLI_AGENT_COMPLETE: "cliAgent.complete",
  // CLI agent — main→renderer events
  CLI_AGENT_EVENT: "cliAgent.event",

  // What an agent changed in a folder: every call is in shared/changes.d.cts
  CHANGES: "changes",

  // Connections — invoke
  CONNECTIONS_DISCOVER: "connections.discover",
  CONNECTIONS_REACH: "connections.reach",
  REMOTE_PROFILES_READ: "remote.profiles.read",
  REMOTE_PROFILES_WRITE: "remote.profiles.write",

  // SSH — invoke
  SSH_CONNECT: "ssh.connect",
  SSH_INSPECT_HOST: "ssh.inspectHost",
  SSH_CHOOSE_KEY: "ssh.chooseKey",
  SSH_TEST_CONNECTION: "ssh.testConnection",
  SSH_DISCONNECT: "ssh.disconnect",
  SSH_PROFILES_READ: "ssh.profiles.read",
  SSH_PROFILES_WRITE: "ssh.profiles.write",
  SSH_FORWARD_ADD: "ssh.forward.add",
  SSH_FORWARD_REMOVE: "ssh.forward.remove",
  SSH_FORWARD_LIST: "ssh.forward.list",

  // SSH — main→renderer events
  SSH_STATUS_CHANGE: "ssh.statusChange",
  SSH_FORWARDS_CHANGED: "ssh.forwardsChanged",
  SSH_PROFILES_CHANGED: "ssh.profilesChanged",

  // Menu — main→renderer events
  MENU_CREATE_TAB: "menu.createTab",
  MENU_CLOSE_TAB: "menu.closeTab",
  MENU_BRING_BACK: "menu.bringBack",
  MENU_SIZE: "menu.size",
  /** The system handed Tron folders to open, and the page takes them. */
  APP_OPEN_FOLDERS: "app.openFolders",
  APP_TAKE_FOLDERS: "app.takeFolders",
  // The tron command, see shared/tronCommand.cjs
  SKILL_FOR_AGENTS: "skills.forAgents",
  COMMAND_ASKS: "command.asks",
  COMMAND_ACTS: "command.acts",
  COMMAND_GONE: "command.gone",
  COMMAND_ANSWER: "command.answer",
  COMMAND_DONE: "command.done",
  /** How many sessions wait for somebody. */
  APP_WAITING: "app.waiting",
  /** The keys that show and hide Tron from any program. */
  APP_SUMMON: "app.summon",
  WINDOW_SIZE: "window.size",

  // Config — invoke
  CONFIG_READ: "config.read",
  CONFIG_WRITE: "config.write",
  CONFIG_CHANGED: "config.changed",
  CHECKS: "checks",
  CHECKS_CHANGED: "checks.changed",
  CONFIG_GET_SYSTEM_PATHS: "config.getSystemPaths",
  STORAGE_KEYCHAIN: "storage.keychain",
  STORAGE_BROKEN: "storage.broken",
  STORAGE_TROUBLE: "storage.trouble",

  // Sync Tabs — invoke
  SYNC_TABS_READ: "savedTabs.read",
  SYNC_TABS_WRITE: "savedTabs.write",

  // Pointing at something in the page of a pane
  PAGE_POINT: "page.point",
  PAGE_PICTURE: "page.picture",

  // Web Server — invoke
  WEB_SERVER_START: "webServer.start",
  WEB_SERVER_STOP: "webServer.stop",
  WEB_SERVER_STATUS: "webServer.status",
  WEB_SERVER_CHECK_PORT: "webServer.checkPort",

  // Devices that may use this computer — invoke, and an event when the list changes
  DEVICES_LIST: "devices.list",
  DEVICES_CODE: "devices.code",
  DEVICES_REMOVE: "devices.remove",
  DEVICES_OPEN: "devices.open",
  DEVICES_SELF: "devices.self",
  DEVICES_CHANGED: "devices.changed",
  CALLS_KEY: "calls.key",
  CALLS_WANT: "calls.want",
  CALLS_WANTED: "calls.wanted",
  CALLS_FORGET: "calls.forget",
  PAGE_HERE: "page.here",
  DEVICES_HTTPS: "devices.https",
  DEVICES_HTTPS_AGAIN: "devices.httpsAgain",

  // This computer is back from sleep — event
  POWER_WAKE: "power.wake",

  // The app's terminals, for devices that open them elsewhere — the app sends names, pages invoke the list and open, and hear changes
  APP_NAMES: "app.names",
  APP_SESSIONS: "app.sessions",
  APP_OPEN: "app.open",
  APP_SESSIONS_CHANGED: "app.sessionsChanged",
  /** On another computer that the app is connected to: one more terminal there, and another try to reach it. */
  APP_ANOTHER: "app.another",
  APP_AGAIN: "app.again",
  /** A device has it on its screen, and somebody looks at it. */
  APP_SEEN: "app.seen",
  /** The conversation of a session of the app, what is new in it, and what somebody does in it on a device. */
  APP_CONVERSATION: "app.conversation",
  APP_CONVERSATION_CHANGED: "app.conversationChanged",
  APP_ACT: "app.act",
  /** The same for the page of the app, which does it. */
  APP_WISHES: "app.wishes",
  APP_WISH_DONE: "app.wishDone",

  // Updater — invoke
  UPDATER_CHECK: "updater.checkForUpdates",
  UPDATER_DOWNLOAD: "updater.downloadUpdate",
  UPDATER_QUIT_AND_INSTALL: "updater.quitAndInstall",
  UPDATER_GET_STATUS: "updater.getStatus",
  UPDATER_GET_VERSION: "updater.getVersion",
  UPDATER_IS_FREE: "updater.isFree",

  // Updater — main→renderer events
  UPDATER_STATUS: "updater.status",

  // Window — main→renderer events
  WINDOW_CONFIRM_CLOSE: "window.confirmClose",
  // Window — renderer→main (send)
  WINDOW_CLOSE_HEARD: "window.closeHeard",
  WINDOW_CLOSE_CONFIRMED: "window.closeConfirmed",
  WINDOW_CLOSE_CANCELLED: "window.closeCancelled",
  WINDOW_PUT_AWAY: "window.putAway",
  WINDOW_SHOW: "window.show",
  WINDOW_QUIT: "window.quit",
} as const;

/** Dynamic channel: terminal echo for a specific session */
export const terminalEchoChannel = (sessionId: string) =>
  `terminal.echo:${sessionId}`;
