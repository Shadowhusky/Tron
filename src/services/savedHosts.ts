import { IPC } from "../constants/ipc";
import type { RemoteServerProfile, SSHConnectionConfig } from "../types";

type SavedHost = SSHConnectionConfig & { savedPassword?: string; savedPassphrase?: string };

/** Whether the shell at the other end is a new one, and whether its output goes on where it was. */
export interface ShellThere {
  isNew?: boolean;
  goesOn?: boolean;
}

const findHost = async (profileId: string) => (((await window.electron?.ipcRenderer?.invoke("ssh.profiles.read")) || []) as SavedHost[]).find((host) => host.id === profileId);

/** Whether a connection to it asks for no password. */
export async function signsInAlone(profileId: string) {
  const host = await findHost(profileId).catch(() => undefined);
  return !!host && (host.authMethod !== "password" || !!host.savedPassword);
}

/** Opens a shell on a saved SSH host, in this folder there. Pass a session id to reattach that pane. */
export async function connectSavedHost(
  profileId: string,
  sessionId?: string,
  cwd?: string,
): Promise<{ sessionId: string; title: string; reconnected?: boolean } & ShellThere> {
  const ipc = window.electron?.ipcRenderer;
  const host = await findHost(profileId);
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
    cwd,
  });
  return { ...result, title: host.name || `${host.username}@${host.host}` };
}

const sameOrigin = (a: string, b: string) => URL.canParse(a) && URL.canParse(b) && new URL(a).origin === new URL(b).origin;

async function readTrons(): Promise<RemoteServerProfile[]> {
  const rows = await window.electron?.ipcRenderer?.invoke(IPC.REMOTE_PROFILES_READ);
  return Array.isArray(rows) ? rows : [];
}

/** What another computer gave this one when it let it in. */
export const tronToken = async (url: string) =>
  (await readTrons().catch(() => [])).find((row) => row.deviceToken && sameOrigin(row.url, url))?.deviceToken ?? "";

/** That computer no longer knows the token. True when another one was saved for it meanwhile. */
export async function dropTronToken(url: string, token: string) {
  const rows = await readTrons().catch(() => []);
  if (rows.some((row) => row.deviceToken === token)) {
    const kept = rows.map(({ deviceToken, ...row }) => (deviceToken === token ? row : { ...row, deviceToken }));
    await window.electron.ipcRenderer.invoke(IPC.REMOTE_PROFILES_WRITE, kept).catch(() => {});
  }
  return rows.some((row) => row.deviceToken && row.deviceToken !== token && sameOrigin(row.url, url));
}
