import { it, expect, describe, vi, afterAll, afterEach } from "vitest";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { OutputJournal } from "../../server/handlers/replay";
import { StreamCursor } from "../services/streamCursor";
import { isPermanentConnectError } from "../utils/reconnect";
const { certificate, devices, discover, aliases, verify, fingerprint, check } = createRequire(
  import.meta.url,
)("../../shared/connections.cjs");
describe("host discovery", () => {
  it("lists every machine by its name on the network, first those that answer and last those that have to sign in again", () => {
    const Peer = {
      a: { HostName: "B", TailscaleIPs: ["fd7a:115c:a1e0::1", "100.64.1.1"], Online: true, PublicKey: "other" },
      b: { DNSName: "alpha.tail.ts.net.", TailscaleIPs: ["fd7a:115c:a1e0::2"] },
      c: { TailscaleIPs: ["example.org"] },
      d: { HostName: "Old Laptop", DNSName: "attic.tail.ts.net.", TailscaleIPs: ["100.64.1.4"], Expired: true, Online: true },
      phone: { HostName: "localhost", DNSName: "my-phone.tail.ts.net.", TailscaleIPs: ["100.64.1.6"] },
      relay: { HostName: "funnel-ingress-node", TailscaleIPs: ["fd7a:115c:a1e0::5"], Online: true },
      friend: { HostName: "theirs", TailscaleIPs: ["100.64.1.7"], ShareeNode: true },
      exit: { HostName: "se-sto-wg-001", TailscaleIPs: ["100.64.1.8"], ExitNodeOption: true, Location: { City: "Stockholm" } },
    };
    expect(devices({ Peer })).toEqual([
      { name: "B", host: "100.64.1.1", dns: "", online: true },
      { name: "alpha", host: "fd7a:115c:a1e0::2", dns: "alpha.tail.ts.net", online: false },
      { name: "my-phone", host: "100.64.1.6", dns: "my-phone.tail.ts.net", online: false },
      { name: "attic", host: "100.64.1.4", dns: "attic.tail.ts.net", online: false, expired: true },
    ]);
  });
  describe.skipIf(process.platform === "win32")("asking Tailscale", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tron-tailscale-"));
    const command = path.join(folder, "tailscale");
    const answers = (script: string) => {
      vi.stubEnv("TRON_TEST_TAILSCALE", command);
      // The one file on a Mac is the app too, and refuses when it takes itself for that.
      fs.writeFileSync(command, `#!/bin/sh\n[ "$TAILSCALE_BE_CLI" = 1 ] || exit 1\n${script}\n`, { mode: 0o755 });
      return discover("tailscale", true);
    };
    afterEach(() => vi.unstubAllEnvs());
    afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

    it.each([
      ["signed-out", `echo '{"BackendState":"NeedsLogin"}'`],
      ["waiting", `echo '{"BackendState":"NeedsMachineAuth"}'`],
      ["stopped", `echo '{"BackendState":"Stopped"}'`],
      ["stopped", "echo failed to connect to local Tailscale service >&2; exit 1"],
    ])("knows when it is %s", async (trouble, script) => expect(await answers(script)).toMatchObject({ machines: [], trouble }));

    it("sees at once that it runs again, and says when there is none", async () => {
      await answers(`echo '{"BackendState":"Stopped"}'`);
      fs.writeFileSync(command, `#!/bin/sh\necho '{"BackendState":"Running","Peer":{"a":{"HostName":"B","TailscaleIPs":["100.64.1.1"]}}}'\n`);
      expect(await discover("tailscale")).toEqual({ machines: [{ name: "B", host: "100.64.1.1", dns: "", online: false }] });
      fs.rmSync(command);
      expect(await discover("tailscale", true)).toEqual({ machines: [], trouble: "missing" });
    });

    describe("for a certificate", () => {
      const running = (domains: string[], cert: string) =>
        answers(`if [ "$1" = status ]; then echo '{"BackendState":"Running","CertDomains":${JSON.stringify(domains)}}'; exit; fi\n[ "$*" = "cert --cert-file=- --key-file=- studio.tail1234.ts.net" ] || exit 9\n${cert}`);
      const pem = (kind: string, text: string) => `-----BEGIN ${kind}-----\n${text}\n-----END ${kind}-----`;

      it("gets the whole chain and the key", async () => {
        const [own, issuer, key] = [pem("CERTIFICATE", "T1dO"), pem("CERTIFICATE", "SVNTVUVS"), pem("EC PRIVATE KEY", "S0VZ")];
        await running(["studio.tail1234.ts.net"], `cat <<'END'\n${own}\n${issuer}\n${key}\nEND`);
        expect(await certificate()).toEqual({ name: "studio.tail1234.ts.net", cert: `${own}\n${issuer}`, key });
      });
      it("says what is missing for it", async () => {
        await running([], "exit 8");
        expect(await certificate()).toEqual({ trouble: "no-https" });
        await running(["studio.tail1234.ts.net"], "echo 'Access denied: cert access denied' >&2; echo >&2; echo \"Use 'sudo tailscale cert'.\" >&2; exit 1");
        expect(await certificate()).toEqual({ trouble: "no-certificate", detail: "Access denied: cert access denied" });
        await answers(`echo '{"BackendState":"Stopped"}'`);
        expect(await certificate()).toMatchObject({ trouble: "stopped" });
      });
    });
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
