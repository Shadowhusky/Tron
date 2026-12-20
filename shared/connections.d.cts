import type { ConnectConfig } from "ssh2";
type Target = { host: string; port: number; fingerprint?: string };
declare const connections: {
  discover(
    source: string,
    refresh?: boolean,
  ): Promise<{ name: string; host: string }[]>;
  inspectHost(config: Target): Promise<string>;
  verify(
    config: Target,
    profiles: Target[],
  ): {
    options: Pick<ConnectConfig, "hostVerifier">;
    error: () => string | null;
    pin: string;
  };
};
export = connections;
