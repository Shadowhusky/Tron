import { describe, expect, it } from "vitest";
import { mayConnect } from "../../server/origin";

const host = "192.168.1.5:3888";

describe("who may open a socket to the web server", () => {
  it.each([
    ["its own page", { origin: "http://192.168.1.5:3888", host }],
    ["its own page behind a proxy that keeps the name", { origin: "https://tron.example.com", host: "tron.example.com" }],
    ["its own page behind a proxy that does not", { origin: "https://tron.example.com", host: "127.0.0.1:3888", forwardedHost: "tron.example.com" }],
    ["the app", { origin: "file://", host }],
    ["a program without a browser", { host }],
    ["another Tron on the network", { origin: "http://192.168.1.9:3888", host }],
    ["another Tron over Tailscale", { origin: "http://100.101.102.103:3888", host }],
    ["another Tron by its local name", { origin: "http://studio.local:3888", host }],
    ["a site that was allowed", { origin: "https://desk.example.com", host, allowed: "https://a.example, https://desk.example.com/" }],
  ])("%s", (_who, asked) => expect(mayConnect(asked)).toBe(true));

  it.each([
    ["a site on the internet", "https://evil.example"],
    ["one that looks like this computer", "https://192.168.1.5.evil.example"],
    ["one with a public address", "http://8.8.8.8:3888"],
    ["one on somebody else's tailnet", "https://evil.tail1234.ts.net"],
    ["a frame without an origin", "null"],
    ["nonsense", "http://"],
  ])("not %s", (_who, origin) => expect(mayConnect({ origin, host })).toBe(false));
});
