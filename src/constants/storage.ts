// localStorage key constants — single source of truth
import { layoutKey } from "../services/page";

export const STORAGE_KEYS = {
  AI_CONFIG: "tron_ai_config",
  PROVIDER_CONFIGS: "tron_provider_configs",
  CONFIGURED: "tron_configured",
  /** Its own for each tab of a browser. */
  get LAYOUT() {
    return layoutKey();
  },
  THEME: "tron_theme",
  GLOBAL_HISTORY: "tron_global_history",
  AGENT_STATE: "tron_agent_state",
  TUTORIAL_COMPLETED: "tron_tutorial_completed",
  SSH_PROFILES: "tron_ssh_profiles",
  DETECTED_THINKING_MODELS: "tron_detected_thinking_models",
  NATIVE_TOOL_MODELS: "tron_native_tool_models",
  THREAD_WIDTH: "tron_thread_width",
  WHOLE_THOUGHTS: "tron_whole_thoughts",
  TERMINAL_FIRST: "tron_terminal_first",
  /** What somebody has called last in Claude Code and Codex. */
  AGENT_COMMANDS: "tron_agent_commands",
  TERMINAL_SIZE: "tron_terminal_size",
  /** In the storage of the visit, so the next start does not know it. */
  BOX_AWAY: "tron_box_away",
  /** This device has been shown what is open in the app. */
  LOOKED_IN_APP: "tron_looked_in_app",
  CALLS_OFFERED: "tron_calls_offered",
  HOME_OFFERED: "tron_home_offered",
  /** Where something has ended that nobody has seen yet. */
  NEWS: "tron_news",
  /** Somebody knows that closing the window ends nothing. */
  STAYS_TOLD: "tron_stays_told",
  SCANNED_COMMANDS: "tron.scannedCommands",
  SCANNED_COMMANDS_AT: "tron.scannedCommandsTs",
} as const;
