/** Centralized data-testid selectors for E2E tests */

export const sel = {
  // TabBar
  tabBar: '[data-testid="tab-bar"]',
  tab: (id: string) => `[data-testid="tab-${id}"]`,
  tabCreate: '[data-testid="tab-create"]',
  tabSettings: '[data-testid="tab-settings"]',
  tabClose: (id: string) => `[data-testid="tab-close-${id}"]`,

  // SmartInput
  smartInput: '[data-testid="smart-input"]',
  smartInputTextarea: '[data-testid="smart-input-textarea"]',
  modeButton: '[data-testid="mode-button"]',
  modeMenu: '[data-testid="mode-menu"]',
  modeOption: (mode: string) => `[data-testid="mode-option-${mode}"]`,
  sendButton: '[data-testid="send-button"]',
  stopButton: '[data-testid="stop-button"]',
  imageUploadButton: '[data-testid="image-upload-button"]',

  // ContextBar
  contextBar: '[data-testid="context-bar"]',
  cwdDisplay: '[data-testid="cwd-display"]',
  modelSelector: '[data-testid="model-selector"]',
  modelMenu: '[data-testid="model-menu"]',
  modelOption: (name: string) => `[data-testid="model-option-${name}"]`,
  contextRing: '[data-testid="context-ring"]',
  contextModal: '[data-testid="context-modal"]',

  // Settings
  settingsPane: '[data-testid="settings-pane"]',
  settingsNav: (id: string) => `[data-testid="settings-nav-${id}"]`,
  settingsBack: '[data-testid="settings-back"]',
  provider: (id: string) => `[data-testid="provider-${id}"]`,
  moreProviders: '[data-testid="more-providers"]',
  useProvider: (id: string) => `[data-testid="use-${id}"]`,
  modelSelect: '[data-testid="model-select"]',
  modelItem: (name: string) => `[data-testid="model-item-${name}"]`,
  customModelInput: '[data-testid="custom-model-input"]',
  apiKeyInput: '[data-testid="api-key-input"]',
  baseUrlInput: '[data-testid="base-url-input"]',
  baseUrlConfirm: '[data-testid="base-url-confirm"]',
  testConnectionButton: '[data-testid="test-connection-button"]',
  testStatus: '[data-testid="test-status"]',
  themeButton: (id: string) => `[data-testid="theme-${id}"]`,
  hotkeyButton: (action: string) => `[data-testid="hotkey-${action}"]`,
  contextWindowSlider: '[data-testid="context-window-slider"]',
  maxStepsSlider: '[data-testid="max-steps-slider"]',

  // AgentOverlay
  agentOverlay: '[data-testid="agent-overlay"]',
  agentStep: (i: number) => `[data-testid="agent-step-${i}"]`,
  agentStatus: '[data-testid="agent-status"]',
  agentClear: '[data-testid="agent-clear"]',
  agentMinimize: '[data-testid="agent-minimize"]',
  permissionModal: '[data-testid="permission-modal"]',
  permissionAllow: '[data-testid="permission-allow"]',
  permissionDeny: '[data-testid="permission-deny"]',
  thinkingToggle: '[data-testid="thinking-toggle"]',
  autoexecToggle: '[data-testid="autoexec-toggle"]',

  // Setup and tour
  onboardingWizard: '[data-testid="onboarding-wizard"]',
  onboardingNext: '[data-testid="onboarding-next"]',
  onboardingSkip: '[data-testid="onboarding-skip"]',
  setupStep: (id: "looks" | "model" | "try") => `[data-testid="setup-${id}"]`,
  setupMore: '[data-testid="setup-more"]',
  setupOthers: '[data-testid="setup-others"]',
  setupConnect: (id: string) => `[data-testid="setup-connect-${id}"]`,
  tour: '[data-testid="tour"]',
  tourNext: '[data-testid="tour-next"]',

  // Close Confirm Modal
  closeConfirmModal: '[data-testid="close-confirm-modal"]',
  closeConfirmSave: '[data-testid="close-confirm-save"]',
  closeConfirmDiscard: '[data-testid="close-confirm-discard"]',
  closeConfirmCancel: '[data-testid="close-confirm-cancel"]',

  // Tab Create Dropdown
  tabCreateDropdown: '[data-testid="tab-create-dropdown"]',
  tabCreateTerminal: '[data-testid="tab-create-terminal"]',
  tabCreateSSH: '[data-testid="tab-create-ssh"]',

  // Agent Status Bar
  agentStatusBar: '[data-testid="agent-status-bar"]',

  // Connect a machine
  connectMachine: '[data-testid="connect-machine"]',
  connectPage: '[data-testid="connect-page"]',
  remoteAddress: '[data-testid="remote-address"]',
  hostKey: '[data-testid="host-key"]',

  // Saved sessions
  tabSaveRemote: '[data-testid="tab-save-remote"]',
  tabLoadSaved: '[data-testid="tab-load-saved"]',
  savedTabsModal: '[data-testid="saved-tabs-modal"]',
  savedTabLoad: (id: string) => `[data-testid="saved-tab-load-${id}"]`,
};
