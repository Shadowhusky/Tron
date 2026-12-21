import { it, expect, describe, vi } from "vitest";
import { createRequire } from "node:module";
import { OutputJournal } from "../../server/handlers/replay";
import { StreamCursor } from "../services/streamCursor";
import { isPermanentConnectError } from "../utils/reconnect";
const { devices, aliases, verify, fingerprint, check } = createRequire(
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
          e: { HostName: "funnel-ingress-node", TailscaleIPs: ["fd7a:115c:a1e0::5"], Online: true },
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
describe("after sleep", () => {
  const host = (answers: "at once" | "never" | "not connected") => ({
    destroy: vi.fn(),
    unforwardIn: vi.fn((_address: string, _port: number, answer: (error?: Error) => void) => {
      if (answers === "not connected") throw new Error("Not connected");
      if (answers === "at once") answer(new Error("Unable to unbind from 127.0.0.1:0"));
    }),
  });

  it("keeps a connection that answers, also with a refusal, and cuts one that does not", () => {
    vi.useFakeTimers();
    try {
      const [alive, gone] = [host("at once"), host("never")];
      check(alive, 5000);
      check(gone, 5000);
      vi.advanceTimersByTime(4999);
      expect(gone.destroy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect([alive.destroy.mock.calls.length, gone.destroy.mock.calls.length]).toEqual([0, 1]);
      expect(alive.unforwardIn).toHaveBeenCalledWith("127.0.0.1", 0, expect.any(Function));
    } finally {
      vi.useRealTimers();
    }
  });

  it("cuts a connection that cannot even be asked", () => {
    const closed = host("not connected");
    check(closed, 5000);
    expect(closed.destroy).toHaveBeenCalledTimes(1);
  });
});
