import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { certificateSource, keepCertificate, openFront, type Secure } from "../../server/secure";
import { selfSigned } from "./fixtures/certificate";

const NAME = "studio.tail1234.ts.net";
const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function open() {
  const seen: string[] = [];
  const plain = http.createServer((req, res) => {
    seen.push(`${req.socket.remoteAddress} ${"encrypted" in req.socket ? "tls" : "plain"} ${req.url}`);
    let body = "";
    req.on("data", (part) => (body += part)).on("end", () => res.end(`heard ${body.length}`));
  });
  const wss = new WebSocketServer({ server: plain, path: "/ws" });
  wss.on("connection", (ws, req) => ws.on("message", (words) => ws.send(`${words} ${req.socket.bytesRead > 0}`)));
  const { front, install } = openFront(plain);
  await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((done) => (wss.close(), plain.closeAllConnections(), front.close(done))));
  const { port } = front.address() as AddressInfo;
  const ask = (scheme: "http" | "https", path: string, body = "") =>
    new Promise<string>((resolve, reject) => {
      const req = (scheme === "https" ? https : http).request({ host: "127.0.0.1", port, path, method: body ? "POST" : "GET", rejectUnauthorized: false, agent: false }, (res) => {
        let said = "";
        res.on("data", (part) => (said += part)).on("end", () => resolve(said));
      });
      req.on("error", reject).end(body);
    });
  const talk = (scheme: "ws" | "wss") =>
    new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`${scheme}://127.0.0.1:${port}/ws`, { rejectUnauthorized: false });
      ws.on("open", () => ws.send("hello")).on("message", (words) => (resolve(String(words)), ws.close())).on("error", reject);
    });
  return { port, install, ask, talk, seen };
}

describe("one port for both", () => {
  it("answers whoever asks, with and without TLS, also large requests and sockets", async () => {
    const { install, ask, talk, seen } = await open();
    install(selfSigned(NAME));
    const large = "x".repeat(3_000_000);
    expect(await ask("http", "/a", large)).toBe("heard 3000000");
    expect(await ask("https", "/b", large)).toBe("heard 3000000");
    expect(seen).toEqual(["127.0.0.1 plain /a", "127.0.0.1 tls /b"]);
    expect([await talk("ws"), await talk("wss")]).toEqual(["hello true", "hello true"]);
  });

  it("ends a conversation in TLS until there is a certificate, and takes a new one while it runs", async () => {
    const { port, install, ask } = await open();
    await expect(ask("https", "/")).rejects.toThrow();
    expect(await ask("http", "/")).toBe("heard 0");
    const name = () => new Promise<string>((resolve) => {
      const req = https.get({ host: "127.0.0.1", port, rejectUnauthorized: false, agent: false }, (res) => (resolve(new X509Certificate((res.socket as import("tls").TLSSocket).getPeerCertificate().raw).subject), res.resume()));
      req.end();
    });
    install(selfSigned(NAME));
    expect(await name()).toBe(`CN=${NAME}`);
    install(selfSigned("other.example"));
    expect(await name()).toBe("CN=other.example");
  });

  it("does not fall over when somebody says nothing, or hangs up", async () => {
    const { port, ask } = await open();
    const quiet = net.connect(port, "127.0.0.1");
    await new Promise((resolve) => quiet.once("connect", resolve));
    quiet.resetAndDestroy();
    net.connect(port, "127.0.0.1").on("error", () => {}).end();
    expect(await ask("http", "/")).toBe("heard 0");
  });
});

describe("the certificate", () => {
  it("comes from Tailscale, from files, or not at all", async () => {
    expect(certificateSource({})).toBeNull();
    expect(certificateSource({ TRON_HTTPS: "tailscale" })).toBeTypeOf("function");
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tron-certificate-"));
    closing.push(() => fs.rmSync(folder, { recursive: true, force: true }));
    const { cert, key } = selfSigned("tron.example");
    fs.writeFileSync(path.join(folder, "cert.pem"), cert);
    fs.writeFileSync(path.join(folder, "key.pem"), key);
    const files = { TRON_HTTPS_CERT: path.join(folder, "cert.pem"), TRON_HTTPS_KEY: path.join(folder, "key.pem") };
    expect(await certificateSource(files)!()).toEqual({ name: "tron.example", cert, key });
    expect(await certificateSource({ ...files, TRON_HTTPS_KEY: path.join(folder, "gone.pem") })!()).toMatchObject({ trouble: "no-certificate" });
  });

  it("is fetched again in time, sooner when there was none, and at once when somebody asks", async () => {
    vi.useFakeTimers();
    closing.push(() => vi.useRealTimers());
    const found = [{ trouble: "no-https" }, { trouble: "no-https" }, { name: NAME, cert: "1", key: "1" }, { trouble: "stopped" }, { name: NAME, cert: "2", key: "2" }] as Awaited<ReturnType<Parameters<typeof keepCertificate>[0]>>[];
    const used: string[] = [];
    const states: Secure["state"][] = [];
    let asked = 0;
    const certificate = keepCertificate(async () => found[Math.min(asked++, found.length - 1)], ({ cert }) => used.push(cert), ({ state }) => states.push(state));
    await vi.advanceTimersByTimeAsync(0);
    expect(certificate.now).toMatchObject({ state: "failed", trouble: "no-https" });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked).toBe(2);
    certificate.again();
    expect(certificate.now.state).toBe("asking");
    await vi.advanceTimersByTimeAsync(0);
    expect(certificate.now).toEqual({ state: "on", name: NAME });
    // What was good a moment ago stays when Tailscale is away for a while.
    await vi.advanceTimersByTimeAsync(12 * 3_600_000);
    expect(certificate.now.state).toBe("on");
    await vi.advanceTimersByTimeAsync(12 * 3_600_000);
    expect(used).toEqual(["1", "2"]);
    expect(states).toEqual(["failed", "failed", "asking", "on", "on", "on"]);
  });
});
