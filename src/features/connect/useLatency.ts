import { useEffect, useSyncExternalStore } from "react";
import { IPC } from "../../constants/ipc";
import { isGatewayMode, isSshOnly } from "../../services/mode";
import { probeServer } from "../../services/probeServer";
import type { Listed } from "./machineList";
import { TRON_PORT } from "./target";

export interface Health {
  /** One round trip, or null when nothing answered. */
  ms: number | null;
  /** Something answers on Tron's usual port. */
  tron?: boolean;
}

/** Long enough that reopening the page does not knock on every machine's SSH port again. */
const FRESH_MS = 60_000;
const AT_ONCE = 6;

const measured = new Map<string, Health & { at: number }>();
const pending = new Set<string>();
const queue: Listed[] = [];
const watchers = new Set<() => void>();
let running = 0;
let version = 0;

const where = ({ ssh, tronUrl }: Listed) => tronUrl ?? `${ssh!.host} ${ssh!.port ?? 22}`;

const knock = (host: string, port: number): Promise<{ open: boolean; ms: number | null }> =>
  window.electron.ipcRenderer.invoke(IPC.CONNECTIONS_REACH, { host, port });

async function measure({ source, ssh, tronUrl }: Listed): Promise<Health | null> {
  if (tronUrl) {
    if (location.protocol === "https:" && tronUrl.startsWith("http:")) return null;
    return probeServer(tronUrl).then(({ ms }) => ({ ms }), () => ({ ms: null }));
  }
  if (isSshOnly() || isGatewayMode()) return null;
  const { host, port = 22 } = ssh!;
  if (source !== "tailscale") return { ms: (await knock(host, port)).ms };
  const tron = await knock(host, TRON_PORT);
  // Some firewalls swallow closed ports, so silence there says nothing about the machine.
  return { ms: tron.ms ?? (await knock(host, port)).ms, tron: tron.open };
}

async function work() {
  running++;
  for (let machine = queue.shift(); machine; machine = queue.shift()) {
    const id = where(machine);
    const health = await measure(machine).catch(() => null);
    pending.delete(id);
    if (!health) continue;
    measured.set(id, { ...health, at: Date.now() });
    version++;
    watchers.forEach((redraw) => redraw());
  }
  running--;
}

function check(machines: Listed[]) {
  for (const machine of machines) {
    const id = where(machine);
    if (machine.offline || pending.has(id) || Date.now() - (measured.get(id)?.at ?? 0) < FRESH_MS) continue;
    pending.add(id);
    queue.push(machine);
  }
  for (let free = Math.min(AT_ONCE - running, queue.length); free > 0; free--) void work();
}

const watch = (redraw: () => void) => {
  watchers.add(redraw);
  return () => void watchers.delete(redraw);
};

/** How far away each machine in the list is. Typed addresses are never knocked on. */
export function useLatency(machines: Listed[]): (machine: Listed) => Health | undefined {
  useSyncExternalStore(watch, () => version);
  useEffect(() => check(machines), [machines]);
  return (machine) => (machine.offline ? { ms: null } : measured.get(where(machine)));
}
