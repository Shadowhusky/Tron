import { useEffect, useMemo, useState } from "react";
import { useMachines } from "../../contexts/MachineContext";
import type { LineColour, RemoteServerProfile, SSHConnectionConfig } from "../../types";
import { assignColours, machineKey } from "../../utils/machines";

type SshProfile = SSHConnectionConfig & { savedPassword?: string; savedPassphrase?: string };

interface Machine {
  id: string;
  /** What its sessions and its colour go by. */
  key: string;
  name: string;
  address: string;
  colour: LineColour;
}
export type SavedMachine = Machine & ({ kind: "ssh"; profile: SshProfile } | { kind: "remote"; profile: RemoteServerProfile });

const CHANNEL = { ssh: "ssh.profiles", remote: "remote.profiles" };
const CHANGED = { ssh: "tron:ssh-profiles-changed", remote: "tron:remote-profiles-changed" };

/** Whoever shows them reads them when one has changed. */
const readAgain = () => void window.dispatchEvent(new Event(CHANGED.ssh));

async function read<T>(kind: SavedMachine["kind"]): Promise<T[]> {
  const rows = await window.electron.ipcRenderer.invoke(`${CHANNEL[kind]}.read`);
  return Array.isArray(rows) ? rows : [];
}

/** Takes one machine out and writes the others back as they were. */
async function remove({ kind, id }: SavedMachine) {
  const rest = (await read<{ id: string }>(kind)).filter((row) => row.id !== id);
  if (!(await window.electron.ipcRenderer.invoke(`${CHANNEL[kind]}.write`, rest))) throw new Error("Could not save the list.");
  window.dispatchEvent(new Event(CHANGED[kind]));
}

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Every machine somebody saved, SSH hosts and computers running Tron together. Null until they are read. */
export function useSavedMachines() {
  const { given } = useMachines();
  const [profiles, setProfiles] = useState<{ ssh: SshProfile[]; remote: RemoteServerProfile[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    const load = async () => {
      try {
        const [ssh, remote] = await Promise.all([read<SshProfile>("ssh"), read<RemoteServerProfile>("remote")]);
        if (gone) return;
        setProfiles({ ssh, remote });
        setFailed(false);
      } catch {
        if (!gone) setFailed(true);
      }
    };
    void load();
    const events = ["focus", ...Object.values(CHANGED)];
    events.forEach((name) => window.addEventListener(name, load));
    return () => {
      gone = true;
      events.forEach((name) => window.removeEventListener(name, load));
    };
  }, []);

  const machines = useMemo<SavedMachine[] | null>(() => {
    if (!profiles) return null;
    const found = [
      ...profiles.ssh.map((profile) => ({
        kind: "ssh" as const,
        id: profile.id,
        key: machineKey({ sshProfileId: profile.id }),
        name: profile.name || profile.host,
        address: `${profile.username}@${profile.host}${profile.port && profile.port !== 22 ? `:${profile.port}` : ""}`,
        profile,
      })),
      ...profiles.remote.map((profile) => ({
        kind: "remote" as const,
        id: profile.id,
        key: machineKey({ remoteUrl: profile.url }),
        name: profile.name || host(profile.url),
        address: host(profile.url),
        profile,
      })),
    ];
    const colours = assignColours(found, given);
    return found.map((m) => ({ ...m, colour: colours[m.key] })).sort((a, b) => a.name.localeCompare(b.name));
  }, [profiles, given]);

  return { machines, failed, remove, readAgain };
}
