import { IPC } from "../../constants/ipc";
import type { RemoteServerProfile, SSHConnectionConfig } from "../../types";

export type SshProfile = SSHConnectionConfig & { savedPassword?: string; savedPassphrase?: string };

export const newId = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

async function read<T>(channel: string): Promise<T[]> {
  const rows = await window.electron.ipcRenderer.invoke(channel);
  return Array.isArray(rows) ? rows : [];
}

async function write(channel: string, rows: unknown[], changed: string) {
  if (!(await window.electron.ipcRenderer.invoke(channel, rows)))
    throw new Error("Could not save. Check that Tron can write to its folder.");
  window.dispatchEvent(new Event(changed));
}

export const readSsh = () => read<SshProfile>(IPC.SSH_PROFILES_READ);
export const readTron = () => read<RemoteServerProfile>(IPC.REMOTE_PROFILES_READ);

const writeSsh = (rows: SshProfile[]) => write(IPC.SSH_PROFILES_WRITE, rows, "tron:ssh-profiles-changed");
const writeTron = (rows: RemoteServerProfile[]) => write(IPC.REMOTE_PROFILES_WRITE, rows, "tron:remote-profiles-changed");

/** Replaces or adds one row. What the caller does not know about, such as forwards, stays. */
const put = <T extends { id: string }>(rows: T[], row: T) =>
  rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? { ...r, ...row } : r)) : [...rows, row];

export async function saveSsh({ password, passphrase, ...profile }: SSHConnectionConfig) {
  await writeSsh(
    put(await readSsh(), {
      ...profile,
      savedPassword: profile.saveCredentials ? password : undefined,
      savedPassphrase: profile.saveCredentials ? passphrase : undefined,
    }),
  );
}

export const saveTron = async (profile: RemoteServerProfile) => writeTron(put(await readTron(), profile));
export const removeSsh = async (id: string) => writeSsh((await readSsh()).filter((p) => p.id !== id));
export const removeTron = async (id: string) => writeTron((await readTron()).filter((p) => p.id !== id));

export const sameHost = (a: { host: string; port?: number }, b: { host: string; port?: number }) =>
  a.host.toLowerCase() === b.host.toLowerCase() && (a.port ?? 22) === (b.port ?? 22);

/** The key pinned for an address, whichever saved machine holds it. */
export const pinnedKey = (rows: SshProfile[], at: { host: string; port: number }) =>
  rows.find((p) => p.fingerprint && sameHost(p, at))?.fingerprint;

export async function forgetKey(at: { host: string; port: number }) {
  await writeSsh((await readSsh()).map((p) => (sameHost(p, at) ? { ...p, fingerprint: undefined } : p)));
}
