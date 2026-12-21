/**
 * Deployment mode and access restriction singletons.
 *
 * Mode (TRON_MODE):
 * - "local"   — full local PTY + SSH (self-hosted, Electron)
 * - "gateway" — cloud/hosted deployment (node-pty optional)
 *
 * SSH-only (TRON_SSH_ONLY):
 * - Separate toggle that restricts access to SSH sessions only.
 * - Blocks local terminal creation, file ops, server shell access.
 * - Gateway mode defaults to sshOnly=true, but can be overridden.
 */

export type TronMode = "local" | "gateway";

let _mode: TronMode = "local";
let _sshOnly = false;
let _hostName = "";
let _keepsDevices = false;

export function getMode(): TronMode {
  return _mode;
}

export function setMode(m: TronMode) {
  _mode = m;
}

export function setSshOnly(v: boolean) {
  _sshOnly = v;
}

export function isGatewayMode() {
  return _mode === "gateway";
}

export function isLocalMode() {
  return _mode === "local";
}

/** Whether local terminal access is restricted (SSH connections only). */
export function isSshOnly() {
  return _sshOnly;
}

export function setHostName(name?: string) {
  _hostName = name ?? "";
}

/** The computer behind this page in web mode, or "" inside the desktop app. */
export function getHostName() {
  return _hostName;
}

/** Whether devices sign in at the server behind this page, and those that are in may see and let in others. */
export function setKeepsDevices(v: boolean) {
  _keepsDevices = v;
}

export function keepsDevices() {
  return _keepsDevices;
}
