import type { Target } from "./target";

const PRIVATE = /^(localhost|127\.|\[::1\]|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|.+\.ts\.net$)/i;

/** The line under the address field: what it made of the text. It only turns into an error after Enter. */
export function noteFor(target: Target, state: { refused: boolean; nothing: boolean }): { text: string; failed: boolean } {
  if (target.kind === "invalid") return { text: target.reason, failed: state.refused };
  if (state.nothing) return { text: "No machine matches. Type an address, like user@host.", failed: state.refused };
  if (target.kind === "none" && state.refused) return { text: "Type an address, like user@host.", failed: true };
  if (target.kind === "ssh") return { text: target.note ?? "", failed: false };
  if (target.kind !== "tron") return { text: "", failed: false };
  const { protocol, hostname } = new URL(target.url);
  if (location.protocol === "https:" && protocol === "http:")
    return { text: "This page is secure, so it can only reach links that start with https://.", failed: state.refused };
  if (protocol === "http:" && !PRIVATE.test(hostname))
    return { text: [target.note, "http is not encrypted, so use it on a network you trust."].filter(Boolean).join(" "), failed: false };
  return { text: target.note ?? "", failed: false };
}
