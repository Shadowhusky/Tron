import type { Client, ConnectConfig } from "ssh2";
type Target = { host: string; port: number; fingerprint?: string };
declare const connections: {
  newClient(): Client;
  discover(
    source: string,
    refresh?: boolean,
  ): Promise<{ name: string; host: string }[]>;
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
