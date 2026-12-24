import type { Client, ConnectConfig } from "ssh2";
type Target = { host: string; port: number; fingerprint?: string };
type Machine = { name: string; host: string; port?: number; username?: string; privateKeyPath?: string; dns?: string; online?: boolean; expired?: boolean };
type Trouble = "missing" | "signed-out" | "waiting" | "stopped" | "silent" | "unreadable";
type Certificate = { name: string; cert: string; key: string };
declare const connections: {
  /** `no-https`: it is off in the whole network of the person. `detail` is what Tailscale said about it. */
  certificate(): Promise<Certificate | { trouble: Trouble | "no-https" | "no-certificate"; detail?: string; app?: string }>;
  newClient(): Client;
  discover(
    source: string,
    refresh?: boolean,
  ): Promise<{ machines: Machine[]; trouble?: Trouble; app?: string }>;
  reach(config: Target): Promise<{ open: boolean; ms: number | null }>;
  inspectHost(config: Target): Promise<string>;
  verify(
    config: Target,
    profiles: Target[],
  ): {
    options: Pick<ConnectConfig, "hostVerifier">;
    error: () => string | null;
    pin: string;
  };
  check(client: Client, within: number): void;
};
export = connections;
