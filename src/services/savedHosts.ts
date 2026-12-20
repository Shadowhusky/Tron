import type { SSHConnectionConfig } from "../types";

type SavedHost = SSHConnectionConfig & { savedPassword?: string; savedPassphrase?: string };

/** Opens a shell on a saved SSH host. Pass a session id to reattach that pane. */
export async function connectSavedHost(
  profileId: string,
  sessionId?: string,
): Promise<{ sessionId: string; title: string; reconnected?: boolean }> {
  const ipc = window.electron?.ipcRenderer;
  const hosts = ((await ipc?.invoke("ssh.profiles.read")) || []) as SavedHost[];
  const host = hosts.find((h) => h.id === profileId);
  if (!ipc || !host) throw new Error("SSH profile not found. Connect to the machine again.");
  // Credentials are stored under their own names; `password` only ever travels with a connect call.
  if (host.authMethod === "password" && !host.savedPassword) {
    throw new Error(`"${host.name}" has no saved password. Connect again and choose to save it.`);
  }
  const result = await ipc.invoke("ssh.connect", {
    ...host,
    password: host.savedPassword,
    passphrase: host.savedPassphrase,
    cols: 80,
    rows: 30,
    sessionId,
  });
  return { ...result, title: host.name || `${host.username}@${host.host}` };
}
