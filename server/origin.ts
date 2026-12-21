import { isIP, BlockList } from "net";

const PRIVATE = new BlockList();
for (const [address, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["169.254.0.0", 16], ["127.0.0.0", 8], ["100.64.0.0", 10]] as const)
  PRIVATE.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) PRIVATE.addSubnet(address, bits, "ipv6");

/** Names nobody can register, so no site on the internet has one. */
const LOCAL_NAME = /^(localhost|[^.]+|.+\.(local|lan|internal|home\.arpa))$/i;

function isNearby(hostname: string) {
  const address = hostname.replace(/^\[|\]$/g, "");
  const kind = isIP(address);
  return kind ? PRIVATE.check(address, kind === 6 ? "ipv6" : "ipv4") : LOCAL_NAME.test(address);
}

interface Asked {
  origin?: string;
  host?: string;
  /** What a proxy in front of the server says it was asked for. */
  forwardedHost?: string;
  /** TRON_ORIGINS: further sites that may connect, or "*". */
  allowed?: string;
}

/**
 * Every web site someone visits can try to open a socket to this computer, and its browser says which one is asking.
 * Tron's own page, a Tron on the same network and programs without a browser may connect. Other sites may not.
 */
export function mayConnect({ origin, host, forwardedHost, allowed = "" }: Asked): boolean {
  if (!origin || origin === "file://") return true;
  const list = allowed.split(",").map((entry) => entry.trim().replace(/\/$/, "")).filter(Boolean);
  if (list.includes("*") || list.includes(origin)) return true;
  if (!URL.canParse(origin)) return false;
  const from = new URL(origin);
  return from.host === host || from.host === forwardedHost || isNearby(from.hostname);
}
