/// <reference types="vite/client" />

interface Window {
  /** What the preload script gives the page. Only there in the app. */
  _electronBridge?: { modelProxy?: string; pathOf?: (file: File) => string };
  electron: {
    ipcRenderer: {
      invoke: (channel: string, data?: any) => Promise<any>;
      send: (channel: string, data: any) => void;
      on: (channel: string, func: (...args: any[]) => void) => () => void;
      once: (channel: string, func: (...args: any[]) => void) => void;
      removeListener: (channel: string, func: (...args: any[]) => void) => void;
      checkCommand: (command: string) => Promise<boolean>;
      getCwd: (sessionId: string) => Promise<string | null>;
      getCompletions: (prefix: string, cwd?: string, sessionId?: string) => Promise<string[]>;
      getHistory: (sessionId: string) => Promise<string>;
      scanCommands: () => Promise<string[]>;
      execInTerminal: (
        sessionId: string,
        command: string,
      ) => Promise<{ stdout: string; exitCode: number; running?: boolean }>;
      testAIConnection: (config: {
        provider: string;
        model: string;
        apiKey?: string;
        baseUrl?: string;
      }) => Promise<{ success: boolean; error?: string } | boolean>;
      getSystemInfo: (sessionId?: string) => Promise<{
        platform: string;
        arch: string;
        shell: string;
        release: string;
        consoleBuild?: number;
      }>;
      selectFolder: (defaultPath?: string) => Promise<string | null>;
      readConfig: () => Promise<Record<string, unknown> | null>;
      getSystemPaths: () => Promise<Record<string, string>>;
      writeConfig: (data: Record<string, unknown>) => Promise<boolean>;
      /** Only what was changed. Null takes one away. */
      changeConfig: (fields: Record<string, unknown>) => Promise<boolean>;
      readSessions: () => Promise<Record<string, unknown> | null>;
      writeSessions: (data: Record<string, unknown>) => Promise<boolean>;
      openExternal: (url: string) => Promise<void>;
      openPath: (filePath: string) => Promise<string>;
      showItemInFolder: (filePath: string) => Promise<string>;
      flushStorage: () => Promise<void>;
      saveSessionLog: (data: {
        sessionId: string;
        session: Record<string, unknown>;
        interactions: unknown[];
        agentThread: unknown[];
        contextSummary?: string;
      }) => Promise<{
        success: boolean;
        logId?: string;
        filePath?: string;
        error?: string;
      }>;
      // SSH
      testSSHConnection: (config: any) => Promise<{ success: boolean; error?: string }>;
      disconnectSSH: (sessionId: string) => Promise<boolean>;
      readSSHProfiles: () => Promise<any[]>;
      writeSSHProfiles: (profiles: any[]) => Promise<boolean>;
      // Sync Tabs
      readSyncTabs: () => Promise<any[]>;
      writeSyncTabs: (tabs: any[]) => Promise<boolean>;
      // Shell history (zsh/bash/fish)
      getShellHistory: () => Promise<string[]>;
      // Terminal history stats
      getPersistedHistoryStats: () => Promise<{ fileCount: number; totalBytes: number }>;
      clearAllPersistedHistory: () => Promise<{ deletedCount: number }>;
      // Web Server
      startWebServer: (port: number, expose?: boolean, https?: boolean) => Promise<{ success: boolean; port?: number; error?: string }>;
      stopWebServer: () => Promise<{ success: boolean }>;
      getWebServerStatus: () => Promise<{ running: boolean; port: number | null; expose: boolean; localIPs: string[]; error: string | null }>;
      checkPort: (port: number) => Promise<{ available: boolean; by?: string }>;
      // Updater
      checkForUpdates: () => Promise<void>;
      downloadUpdate: () => Promise<void>;
      quitAndInstall: () => Promise<void>;
      getUpdateStatus: () => Promise<{
        status: string;
        updateInfo: { version: string; releaseNotes: string } | null;
        downloadProgress: { percent: number; bytesPerSecond: number; transferred: number; total: number } | null;
        failed: "checking" | "downloading" | "installing" | null;
        lastError: string | null;
      }>;
      getAppVersion: () => Promise<string>;
      // Clipboard
      readClipboardImage?: () => Promise<string | null>;
      readClipboardFilePaths?: () => Promise<string[] | null>;
      clipboardReadText?: () => Promise<string>;
    };
  };
}
