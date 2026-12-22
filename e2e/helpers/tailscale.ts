import fs from "node:fs";
import path from "node:path";

interface Device {
  name: string;
  ip: string;
  online?: boolean;
  expired?: boolean;
  /** What the machine calls itself, when that is not its name on the network. */
  hostname?: string;
}

/**
 * Stands in for Tailscale in the folder of a Tron under test, which has none before. Like the real one on a Mac it
 * refuses whoever does not ask for the command. Not for Windows, which starts no scripts this way.
 */
export function tailscaleIn(folder: string) {
  const answer = path.join(folder, "tailscale.json");
  const says = (status: object) => {
    fs.writeFileSync(answer, JSON.stringify(status));
    const file = answer.replaceAll("'", "'\\''");
    fs.writeFileSync(path.join(folder, "tailscale"), `#!/bin/sh\n[ "$TAILSCALE_BE_CLI" = 1 ] || { echo "The Tailscale GUI failed to start."; exit 1; }\ncat '${file}'\n`, { mode: 0o755 });
  };
  const has = (...devices: Device[]) =>
    says({
      BackendState: "Running",
      Self: { ID: "self" },
      Peer: Object.fromEntries(
        devices.map(({ name, ip, online = false, expired = false, hostname = name }, i) => [
          `key-${i}`,
          { ID: `n${i}`, HostName: hostname, DNSName: `${name}.example.ts.net.`, TailscaleIPs: [ip, `fd7a:115c:a1e0::${i + 1}`], Online: online, Expired: expired },
        ]),
      ),
    });
  return { says, has };
}
