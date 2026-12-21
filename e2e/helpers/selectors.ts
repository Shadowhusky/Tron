/** Centralized data-testid selectors for E2E tests */

export const sel = {
  // Sidebar
  tabBar: '[data-testid="tab-bar"]',
  session: ".session-open",
  sessionClose: ".session-close",
  tabCreateDropdown: '[data-testid="tab-create-dropdown"]',
  tabCreate: '[data-testid="tab-create"]',
  tabSettings: '[data-testid="tab-settings"]',
  activeTab: ".workspace-tab[data-active]",

  // The box and its key
  box: '[data-testid="box"]',
  boxText: '[data-testid="box-text"]',
  key: '[data-testid="key"]',
  keyMenu: '[data-testid="key-menu"]',
  keyOption: (act: string) => `[data-testid="key-option-${act}"]`,
  cwdDisplay: '[data-testid="cwd-display"]',
  modelSelector: '[data-testid="model-selector"]',
  modelMenu: '[data-testid="model-menu"]',
  modelOption: (name: string) => `[data-testid="model-option-${name}"]`,
  contextRing: '[data-testid="context-ring"]',
  contextSheet: '[data-testid="context-sheet"]',
  queued: '[data-testid="queued"]',
  approval: '[data-testid="approval"]',
  approvalAllow: '[data-testid="approval-allow"]',
  approvalDeny: '[data-testid="approval-deny"]',

  // Settings
  settingsPane: '[data-testid="settings-pane"]',
  settingsNav: (id: string) => `[data-testid="settings-nav-${id}"]`,
  settingsBack: '[data-testid="settings-back"]',
  provider: (id: string) => `[data-testid="provider-${id}"]`,
  moreProviders: '[data-testid="more-providers"]',
  useProvider: (id: string) => `[data-testid="use-${id}"]`,
  modelSelect: '[data-testid="model-select"]',
  customModelInput: '[data-testid="custom-model-input"]',
  apiKeyInput: '[data-testid="api-key-input"]',
  baseUrlInput: '[data-testid="base-url-input"]',
  baseUrlConfirm: '[data-testid="base-url-confirm"]',
  testConnectionButton: '[data-testid="test-connection-button"]',
  testStatus: '[data-testid="test-status"]',
  themeButton: (id: string) => `[data-testid="theme-${id}"]`,
  hotkeyButton: (action: string) => `[data-testid="hotkey-${action}"]`,

  // Conversation
  conversation: '[data-testid="agent-overlay"]',
  newConversation: '[data-testid="agent-clear"]',
  toggleConversation: '[data-testid="toggle-agent"]',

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

  // Connect a machine
  connectMachine: '[data-testid="connect-machine"]',
  connectPage: '[data-testid="connect-page"]',
  remoteAddress: '[data-testid="remote-address"]',
  hostKey: '[data-testid="host-key"]',

  // Saved sessions
  tabSaveRemote: '[data-testid="tab-save-remote"]',
  tabLoadSaved: '[data-testid="tab-load-saved"]',
  savedTabsModal: '[data-testid="saved-tabs-modal"]',
};
