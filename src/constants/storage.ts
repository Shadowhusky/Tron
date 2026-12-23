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
  TERMINAL_SIZE: "tron_terminal_size",
  SCANNED_COMMANDS: "tron.scannedCommands",
  SCANNED_COMMANDS_AT: "tron.scannedCommandsTs",
} as const;
