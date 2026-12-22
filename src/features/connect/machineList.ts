import type { RemoteServerProfile } from "../../types";
import { fuzzyScore } from "../../utils/fuzzy";
import { machineKey } from "../../utils/machines";
import { sameHost, type SshProfile } from "./profiles";
import type { SshAddress, Target } from "./target";

export type Source = "tailscale" | "openssh" | "saved";

/** A host Tron found by itself, as `connections.discover` returns it. */
export interface Found extends SshAddress {
  name: string;
  dns?: string;
  online?: boolean;
  /** It has to sign in to its network again before anybody can reach it. */
  expired?: boolean;
}

export interface Listed {
  /** A saved machine's key is the one its sessions and colour go by. */
  key: string;
  source: Source | "typed";
  name: string;
  address: string;
  /** Other names it can be searched by. */
  also?: string;
  ssh?: SshAddress;
  /** Set when it runs Tron, or might. */
  tronUrl?: string;
  /** To sign in with, from a link that had one. */
  code?: string;
  saved?: { ssh: SshProfile } | { tron: RemoteServerProfile };
  /** Its network already knows that it is not there. */
  offline?: boolean;
  expired?: boolean;
}

export interface Sources {
  tailscale: Found[];
  openssh: Found[];
  ssh: SshProfile[];
  tron: RemoteServerProfile[];
}

const lower = (text: string) => text.toLowerCase();
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return url;
  }
};
const newest = (a: { lastConnected?: number }, b: { lastConnected?: number }) => (b.lastConnected ?? 0) - (a.lastConnected ?? 0);

export function showAddress({ host, port, username }: SshAddress): string {
  const where = host.includes(":") && port && port !== 22 ? `[${host}]` : host;
  return `${username ? `${username}@` : ""}${where}${port && port !== 22 ? `:${port}` : ""}`;
}

/** Every machine once, filed where most is known about it: saved, then the SSH config, then Tailscale. */
export function listMachines({ tailscale, openssh, ssh, tron }: Sources): Record<Source, Listed[]> {
  const isDevice = (device: Found, host: string) =>
    [device.host, device.dns, device.dns?.split(".")[0]].some((name) => name && lower(name) === lower(host));
  const offline = (host: string) => tailscale.find((d) => isDevice(d, host))?.online === false || undefined;

  const saved: (Listed & { lastConnected?: number })[] = [
    ...ssh.map((profile) => ({
      key: machineKey({ sshProfileId: profile.id }),
      source: "saved" as const,
      name: profile.name || profile.host,
      address: showAddress(profile),
      ssh: profile,
      saved: { ssh: profile },
      offline: offline(profile.host),
      lastConnected: profile.lastConnected,
    })),
    ...tron.map((profile) => ({
      key: machineKey({ remoteUrl: profile.url }),
      source: "saved" as const,
      name: profile.name || hostOf(profile.url),
      address: profile.url.replace(/^http:\/\//, ""),
      tronUrl: profile.url,
      saved: { tron: profile },
      offline: offline(hostOf(profile.url)),
      lastConnected: profile.lastConnected,
    })),
  ];
  const fromConfig = openssh
    .filter((alias) => !ssh.some((p) => sameHost(p, alias) && (!alias.username || alias.username === p.username)))
    .map<Listed>((alias) => ({
      key: `openssh:${alias.name}`,
      source: "openssh",
      name: alias.name,
      address: showAddress(alias),
      ssh: alias,
      offline: offline(alias.host),
    }));
  const known = [...ssh.map((p) => p.host), ...tron.map((p) => hostOf(p.url)), ...openssh.map((a) => a.host)];
  const devices = tailscale
    .filter((device) => !known.some((host) => isDevice(device, host)))
    .map<Listed>((device) => ({
      key: `tailscale:${device.host}`,
      source: "tailscale",
      name: device.name,
      address: device.host,
      also: device.dns,
      ssh: { host: device.host },
      offline: device.online === false || undefined,
      expired: device.expired,
    }));

  return {
    tailscale: devices.sort((a, b) => Number(!!a.offline) - Number(!!b.offline)),
    openssh: fromConfig,
    saved: saved.sort(newest),
  };
}

function rank(machine: Listed, query: string): number | null {
  const name = lower(machine.name);
  if (name === query) return 4;
  if (name.startsWith(query)) return 3;
  if (name.includes(query)) return 2;
  if ([machine.address, machine.also].some((text) => text && lower(text).includes(query))) return 1;
  return fuzzyScore(query, name) === null ? null : 0;
}

/** Best match first; equal ones keep their order. */
export function searchMachines(machines: Listed[], text: string): Listed[] {
  const query = lower(text.trim().replace(/^ssh\s+/i, ""));
  return machines
    .flatMap((machine) => {
      const score = rank(machine, query);
      return score === null ? [] : [{ machine, score }];
    })
    .sort((a, b) => b.score - a.score)
    .map(({ machine }) => machine);
}

/** What the field shows as its own row: nothing while a name from the list will do. */
export function typedMachine(target: Target, machines: Listed[]): Listed | null {
  if (target.kind === "tron") {
    const { origin, host, protocol } = new URL(target.url);
    const known = machines.find((m) => m.tronUrl && machineKey({ remoteUrl: m.tronUrl }) === machineKey({ remoteUrl: origin }));
    const { code } = target;
    if (known) return code ? { ...known, code } : known;
    return {
      key: machineKey({ remoteUrl: origin }),
      source: "typed",
      name: host,
      address: protocol === "https:" ? "Tron, over https" : "Tron",
      tronUrl: origin,
      ...(code && { code }),
    };
  }
  if (target.kind !== "ssh") return null;
  const { host, port, username, privateKeyPath } = target.address;
  const named = machines.filter((m) => m.ssh && [m.name, m.ssh.host, m.also, m.also?.split(".")[0]].some((n) => n && lower(n) === lower(host)));
  const exact = named.find(
    ({ ssh }) =>
      (!port || port === (ssh!.port ?? 22)) &&
      (!username || username === ssh!.username) &&
      (!privateKeyPath || privateKeyPath === ssh!.privateKeyPath),
  );
  if (exact) return exact;
  if (target.word && searchMachines(machines, host).length) return null;

  const base = named[0]?.ssh;
  const ssh: SshAddress = {
    host: base?.host ?? host,
    port: port ?? base?.port,
    username: username ?? base?.username,
    privateKeyPath: privateKeyPath ?? base?.privateKeyPath,
  };
  const extra = [
    base && base.host !== host && base.host,
    ssh.port && ssh.port !== 22 && `port ${ssh.port}`,
    ssh.privateKeyPath && `key ${ssh.privateKeyPath}`,
  ].filter(Boolean);
  return {
    key: `typed:${lower(ssh.host)}`,
    source: "typed",
    name: showAddress({ host, username }),
    address: extra.join(", ") || "Over SSH",
    ssh,
  };
}
