import { describe, expect, it } from "vitest";
import { listMachines, searchMachines, typedMachine, type Sources } from "../features/connect/machineList";
import { pinnedKey, type SshProfile } from "../features/connect/profiles";
import { parseTarget } from "../features/connect/target";

const profile = (id: string, host: string, extra: Partial<SshProfile> = {}): SshProfile => ({
  id, name: id, host, port: 22, username: "deploy", authMethod: "agent", ...extra,
});
const sources: Sources = {
  tailscale: [
    { name: "attic-pi", host: "100.84.12.31", dns: "attic-pi.example.ts.net", online: false },
    { name: "build-box", host: "100.112.5.3", dns: "build-box.example.ts.net", online: false },
    { name: "studio-mini", host: "100.84.12.7", dns: "studio-mini.example.ts.net", online: true },
    { name: "tower", host: "100.84.12.8", dns: "tower.example.ts.net", online: true },
  ],
  openssh: [
    { name: "db", host: "10.0.4.12", port: 22, username: "postgres" },
    { name: "production", host: "10.0.4.1", port: 22, username: "deploy" },
    { name: "staging", host: "10.0.4.12", port: 22, username: "deploy", privateKeyPath: "~/.ssh/staging" },
  ],
  ssh: [
    profile("build-box", "build-box", { lastConnected: 5 }),
    profile("staging", "10.0.4.12", { lastConnected: 9, fingerprint: "SHA256:staging" }),
  ],
  tron: [{ id: "t", name: "tower", url: "http://100.84.12.8:3888", lastConnected: 7 }],
};
const groups = listMachines(sources);
const all = [...groups.tailscale, ...groups.openssh, ...groups.saved];
const names = (rows: { name: string }[]) => rows.map((r) => r.name);
const typed = (text: string, rows = all) => typedMachine(parseTarget(text), rows);

describe("the machine list", () => {
  it("shows each machine once, where most is known about it", () => {
    expect(names(groups.tailscale)).toEqual(["studio-mini", "attic-pi"]);
    expect(names(groups.openssh)).toEqual(["db", "production"]);
    expect(names(groups.saved)).toEqual(["staging", "tower", "build-box"]);
  });

  it("gives saved machines the key their sessions use, and knows who is offline", () => {
    expect(groups.saved.map((m) => [m.key, !!m.offline])).toEqual([
      ["ssh:staging", false],
      ["remote:http://100.84.12.8:3888", false],
      ["ssh:build-box", true],
    ]);
    expect(groups.tailscale[1].offline).toBe(true);
  });

  it("puts the best match first", () => {
    // "postgres" is in an address, so db comes after every name.
    expect(names(searchMachines(all, "st"))).toEqual(["studio-mini", "staging", "db"]);
    expect(names(searchMachines(all, "staging"))).toEqual(["staging"]);
    expect(names(searchMachines(all, "10.0.4"))).toEqual(["db", "production", "staging"]);
    expect(searchMachines(all, "nothing-like-it")).toEqual([]);
  });

  it("recognises a typed address as a machine in the list", () => {
    expect(typed("deploy@10.0.4.12")?.key).toBe("ssh:staging");
    expect(typed("ssh staging")?.key).toBe("ssh:staging");
    expect(typed("http://100.84.12.8:3888/?token=x")?.key).toBe("remote:http://100.84.12.8:3888");
  });

  it("fills in what the list knows when only a part was typed", () => {
    expect(typed("root@production:2222")).toMatchObject({
      name: "root@production",
      address: "10.0.4.1, port 2222",
      ssh: { host: "10.0.4.1", port: 2222, username: "root" },
    });
  });

  it("offers a bare word as an address only when no name matches", () => {
    expect(typed("stag")).toBeNull();
    expect(typed("vault")).toMatchObject({ source: "typed", name: "vault", ssh: { host: "vault" } });
    expect(typed("sam@vault")).toMatchObject({ name: "sam@vault", address: "Over SSH" });
  });

  it("finds a pinned host key by address, not by name", () => {
    expect(pinnedKey(sources.ssh, { host: "10.0.4.12", port: 22 })).toBe("SHA256:staging");
    expect(pinnedKey(sources.ssh, { host: "10.0.4.12", port: 2222 })).toBeUndefined();
  });
});
