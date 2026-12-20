import { it, expect, describe } from "vitest";
import { createRequire } from "node:module";
import { sshTarget } from "../services/connectionTargets";
import { OutputJournal } from "../../server/handlers/replay";
import { StreamCursor } from "../services/streamCursor";
import { isPermanentConnectError } from "../utils/reconnect";
const { devices, aliases, verify, fingerprint } = createRequire(
  import.meta.url,
)("../../shared/connections.cjs");
describe("host discovery", () => {
  it("returns only named peers, prefers v4, skips expired entries and handles missing state", () => {
    expect(
      devices({
        BackendState: "Running",
        Peer: {
          a: {
            HostName: "B",
            TailscaleIPs: ["fd7a:115c:a1e0::1", "100.64.1.1"],
            Online: true,
            PublicKey: "other",
          },
          b: {
            DNSName: "alpha.tail.ts.net.",
            TailscaleIPs: ["fd7a:115c:a1e0::2"],
          },
          c: { TailscaleIPs: ["example.org"] },
          d: { TailscaleIPs: ["100.64.1.4"], Expired: true },
        },
      }),
    ).toEqual([
      { name: "B", host: "100.64.1.1", dns: "", online: true },
      {
        name: "alpha",
        host: "fd7a:115c:a1e0::2",
        dns: "alpha.tail.ts.net",
        online: false,
      },
    ]);
    expect(() => devices({ BackendState: "Stopped" })).toThrow();
  });
  it("extracts direct aliases, excluding wildcard, Match and proxy instructions", () => {
    const hosts = aliases(
      'Host *\n User other\nHost lab\n HostName = lab.internal\n User dev\n Port 2222\n IdentityFile "~/.ssh/lab key"\nMatch exec "false"\n User root\nHost db\n ProxyJump jump\nHost staging\n ProxyCommand ignored',
    );
    expect(hosts).toEqual([
      {
        name: "lab",
        host: "lab.internal",
        port: 2222,
        username: "dev",
        privateKeyPath: "~/.ssh/lab key",
      },
    ]);
  });
  it("parses simple pasted addresses and never evaluates commands", () => {
    expect(sshTarget("ssh -p 2200 dev@build")).toEqual({
      host: "build",
      username: "dev",
      port: 2200,
    });
    expect(sshTarget("ssh://dev@[::1]:2022/")).toEqual({
      host: "::1",
      username: "dev",
      port: 2022,
    });
    for (const invalid of [
      "ssh -o ProxyCommand=x host",
      "ssh://user:pass@host",
      "a:99999",
      "x; y",
      "ssh host uptime",
    ])
      expect(sshTarget(invalid)).toBeNull();
  });
  it("refuses a replaced host key even when a client passes the new fingerprint", () => {
    const target = { host: "box", port: 22 },
      first = Buffer.from("first"),
      second = Buffer.from("second");
    const guard = verify({ ...target, fingerprint: fingerprint(second) }, [
      { ...target, fingerprint: fingerprint(first) },
    ]);
    expect(guard.options.hostVerifier(first)).toBe(true);
    expect(guard.options.hostVerifier(second)).toBe(false);
    expect(isPermanentConnectError(guard.error())).toBe(true);
    expect(() => verify(target, [])).toThrow(/host key/);
  });
});
describe("output replay", () => {
  it("resumes only missed frames, ignores duplicates, detects eviction and restart", () => {
    const journal = new OutputJournal(1024, 2);
    const cursor = new StreamCursor();
    const start = journal.resume(null);
    cursor.start(start.stream);
    const append = (n: number) =>
      journal.append("terminal.incomingData", { id: "A", data: String(n) });
    expect(cursor.accept(JSON.parse(append(1)).seq)).toBe(true);
    expect(cursor.accept(1)).toBe(false);
    const query = new URLSearchParams(cursor.query()).get("resume");
    append(2);
    append(3);
    const replay = journal.resume(query);
    expect(replay.frames.map((body) => JSON.parse(body).seq)).toEqual([2, 3]);
    expect(replay.stream.gap).toBe(false);
    append(4);
    expect(journal.resume(query).stream.gap).toBe(true);
    expect(journal.resume(null).frames).toEqual([]);
    expect(new OutputJournal().resume(query).stream.gap).toBe(true);
  });
});
