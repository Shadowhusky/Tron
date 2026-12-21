import fs from "fs";
import { isIP } from "net";
import os from "os";

/** In a container the addresses belong to the computer around it, which only the reader knows. */
const inContainer = () => fs.existsSync("/.dockerenv") || fs.existsSync("/run/.containerenv");

/** Where a browser finds this server. */
export function addressesOf(host: string, port: number) {
  const everywhere = host === "0.0.0.0" || host === "::";
  const own = Object.values(os.networkInterfaces()).flatMap((list) => list ?? []);
  const found = !everywhere ? [host] : inContainer() ? [] : own.filter((i) => i.family === "IPv4" && !i.internal).map((i) => i.address);
  const names = found.map((name) => (/^(127\.|::1$)/.test(name) ? "localhost" : isIP(name) === 6 ? `[${name}]` : name));
  return (names.length ? names : ["localhost"]).map((name) => `http://${name}:${port}`);
}

/** For somebody who reads the log of a server without a screen. */
export const invitation = (code: string, addresses: string[]) =>
  [
    "To let a device in, open one of these on it:",
    ...addresses.map((address) => `  ${address}/#${code}`),
    `Or open Tron there and type ${code.slice(0, 4)} ${code.slice(4)}. The code works once, for ten minutes.`,
  ].join("\n");
