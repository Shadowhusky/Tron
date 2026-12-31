import { afterEach, describe, expect, it } from "vitest";
import http, { type IncomingHttpHeaders, type RequestListener } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { placeOf, Ports } from "../../server/ports";
import { selfSigned } from "./fixtures/certificate";

const servers: (http.Server | https.Server)[] = [];
afterEach(() => servers.splice(0).forEach((server) => (server.closeAllConnections(), server.close())));

async function serve(answer: RequestListener, certificate?: { cert: string; key: string }) {
  const server = certificate ? https.createServer(certificate, answer) : http.createServer(answer);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  servers.push(server);
  return { server, url: `${certificate ? "https" : "http"}://localhost:${(server.address() as AddressInfo).port}` };
}

interface Said {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
const ask = (url: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: Buffer } = {}) =>
  new Promise<Said>((resolve, reject) => {
    const request = (url.startsWith("https") ? https : http).request(url, { method, headers, agent: false, rejectUnauthorized: false }, (answer) => {
      let said = "";
      answer.setEncoding("utf8").on("data", (part) => (said += part)).on("end", () => resolve({ status: answer.statusCode!, headers: answer.headers, body: said })).on("error", reject);
    });
    request.on("error", reject);
    request.end(body);
  });

/** Comes in with a ticket, as a browser does, and keeps the cookie. */
async function comeIn(ports: Ports, url: string, device = "phone", scheme = "http", tron?: string) {
  const { port, ticket } = await ports.open(placeOf(url)!, device, tron);
  const at = `${scheme}://127.0.0.1:${port}`;
  const first = await ask(`${at}/.tron/${ticket}?to=${encodeURIComponent("/start?a=1")}`);
  const cookie = String(first.headers["set-cookie"]).split(";")[0];
  return { at, ticket, first, cookie, get: (path: string, more: Parameters<typeof ask>[1] = {}) => ask(at + path, { ...more, headers: { cookie, ...more.headers } }) };
}

describe("placeOf", () => {
  it("knows the addresses that mean this computer, and no others", () => {
    expect(placeOf("http://localhost:5173/a?b#c")).toEqual({ host: "localhost", port: 5173, secure: false, name: "localhost:5173" });
    expect(placeOf("https://0.0.0.0:8443")).toEqual({ host: "localhost", port: 8443, secure: true, name: "0.0.0.0:8443" });
    expect(placeOf("http://[::1]/")).toMatchObject({ host: "::1", port: 80 });
    for (const url of ["http://192.168.1.4:3000", "http://localhost.evil.com", "ftp://localhost", "file:///etc/passwd", "nonsense"]) expect(placeOf(url)).toBeNull();
  });
});

describe("a page of this computer, on another device", () => {
  it("opens with a ticket from Tron, and for nobody else", async () => {
    const heard: IncomingHttpHeaders[] = [];
    const site = await serve((req, res) => (heard.push(req.headers), res.end(`you asked for ${req.url}`)));
    const ports = new Ports("127.0.0.1");
    const { at, first, get, cookie } = await comeIn(ports, site.url);
    expect(first).toMatchObject({ status: 302, headers: { location: "/start?a=1" } });
    expect(String(first.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Lax$/);
    expect(await get("/start?a=1", { headers: { cookie: `theme=dark; ${cookie}; tron-http-3888=secret`, origin: at, referer: `${at}/x` } })).toMatchObject({ status: 200, body: "you asked for /start?a=1" });
    // To the program it is a page of its own computer, and it never sees what opened the door.
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ host: new URL(site.url).host, origin: site.url, referer: `${site.url}/x`, cookie: "theme=dark" });

    for (const path of ["/", "/.tron/", "/.tron/wrong?to=/"]) {
      const stranger = await ask(at + path);
      expect(stranger).toMatchObject({ status: 403 });
      expect(stranger.body).toContain("Open this from Tron");
    }
    expect(heard).toHaveLength(1);
    // Nobody is sent somewhere else.
    const { ticket } = await ports.open(placeOf(site.url)!, "phone");
    const sentTo = async (to: string) => (await ask(`${at}/.tron/${ticket}?to=${encodeURIComponent(to)}`)).headers.location;
    for (const to of ["https://evil.com", "//evil.com", "/\\evil.com", "/\t/evil.com"]) expect(await sentTo(to), to).toBe("/");
    expect(await sentTo("/.//evil.com")).toBe("/evil.com");
  });

  it("has a port that says which one it is for, and never the number of the program", async () => {
    const listen = async (from: number) => {
      const server = http.createServer((_req, res) => res.end("here"));
      for (let port = from; ; port++) {
        const isFree = await new Promise((done) => server.once("error", () => done(false)).listen(port, "::1", () => done(true)));
        if (!isFree) continue;
        servers.push(server);
        return port;
      }
    };
    const ports = new Ports("127.0.0.1");
    const low = await listen(23_871);
    expect(String((await ports.open(placeOf(`http://[::1]:${low}`)!, "phone")).port)).toBe(`4${String(low).slice(1)}`);
    const same = await listen(43_871);
    expect((await ports.open(placeOf(`http://[::1]:${same}`)!, "phone")).port).not.toBe(same);
  });

  it("brings along what lets somebody point at something, but only behind a page, and only for the Tron that asked", async () => {
    const heard: (string | undefined)[] = [];
    const site = await serve((req, res) => {
      heard.push(req.headers["accept-encoding"]?.toString());
      if (req.url === "/data") return void res.setHeader("content-type", "application/json").end("{}");
      res.setHeader("content-type", "text/html; charset=utf-8").setHeader("content-length", 13).end("<h1>Shop</h1>");
    });
    const ports = new Ports("127.0.0.1");
    const { get } = await comeIn(ports, site.url, "phone", "http", "http://studio:3888/some/page");
    const page = { headers: { accept: "text/html", "accept-encoding": "gzip" } };
    const { body, headers } = await get("/", page);
    expect(body).toBe('<h1>Shop</h1><script src="/.tron/pointer.js" async></script>');
    expect(headers["content-length"]).toBeUndefined();
    expect((await get("/data", page)).body).toBe("{}");
    // What a page asks for itself stays as it is.
    expect((await get("/part", { headers: { accept: "*/*", "accept-encoding": "gzip" } })).body).toBe("<h1>Shop</h1>");
    expect(heard).toEqual(["identity", "identity", "gzip"]);
    const script = await get("/.tron/pointer.js");
    expect(script.headers["content-type"]).toContain("text/javascript");
    expect(script.body).toContain('origin !== "http://studio:3888"');
    expect(() => new Function(script.body)).not.toThrow();

    const older = await comeIn(ports, site.url, "tablet");
    expect((await older.get("/", page)).body).toBe("<h1>Shop</h1>");
    expect((await older.get("/.tron/pointer.js")).status).toBe(302);
  });

  it("goes on for a device that comes again, and ends for one that was removed", async () => {
    const site = await serve((_req, res) => res.end("here"));
    const ports = new Ports("127.0.0.1");
    const one = await comeIn(ports, site.url, "phone");
    const other = await comeIn(ports, site.url, "tablet");
    expect(other.at).toBe(one.at);
    expect((await one.get(`/.tron/old?to=/again`)).headers.location).toBe("/again");
    const { ticket } = await ports.open(placeOf(site.url)!, "phone");
    ports.putOut("phone");
    expect((await one.get("/")).status).toBe(403);
    expect((await ask(`${one.at}/.tron/${ticket}`)).status).toBe(403);
    expect((await other.get("/")).status).toBe(200);
  });

  it("puts right what holds only on its own computer", async () => {
    const site = await serve((req, res) => {
      if (req.url === "/old") return void res.writeHead(301, { Location: `${site.url}/new?x=1` }).end();
      if (req.url === "/out") return void res.writeHead(302, { Location: "https://github.com/login" }).end();
      res.writeHead(200, {
        "Set-Cookie": ["a=1; Domain=localhost; Path=/; Secure; SameSite=None", "b=2; Path=/"],
        "Strict-Transport-Security": "max-age=99",
        "Content-Security-Policy": "default-src 'self'; upgrade-insecure-requests; img-src *",
      }).end();
    });
    const { get } = await comeIn(new Ports("127.0.0.1"), site.url);
    expect((await get("/old")).headers.location).toBe("/new?x=1");
    expect((await get("/out")).headers.location).toBe("https://github.com/login");
    const { headers } = await get("/");
    expect(headers["set-cookie"]).toEqual(["a=1; Path=/; SameSite=Lax", "b=2; Path=/"]);
    expect(headers["strict-transport-security"]).toBeUndefined();
    expect(headers["content-security-policy"]).toBe("default-src 'self'; img-src *");
  });

  it("carries everything a page does: uploads, answers without an end, and sockets", async () => {
    const site = await serve((req, res) => {
      if (req.url === "/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" }).write("data: one\n\n");
        return void setTimeout(() => res.write("data: two\n\n"), 50);
      }
      if (req.url === "/unchanged") return void res.writeHead(304, { ETag: '"1"' }).end();
      let size = 0;
      req.on("data", (part) => (size += part.length)).on("end", () => res.end(`${req.method} ${size}`));
    });
    const sockets = new WebSocketServer({ server: site.server, path: "/hot" });
    sockets.on("connection", (socket, req) => {
      socket.send(`${req.headers.origin} ${req.headers["sec-websocket-protocol"]}`);
      socket.on("message", (said) => socket.send(`heard ${said}`));
    });
    const ports = new Ports("127.0.0.1");
    const { at, cookie, get } = await comeIn(ports, site.url);
    expect((await get("/", { method: "POST", body: Buffer.alloc(3_000_000) })).body).toBe("POST 3000000");
    expect((await get("/", { method: "PUT", headers: { "transfer-encoding": "chunked" }, body: Buffer.alloc(9) })).body).toBe("PUT 9");
    expect(await get("/unchanged")).toMatchObject({ status: 304, body: "" });
    expect(await get("/", { method: "HEAD" })).toMatchObject({ status: 200, body: "" });

    const heard = await new Promise<string>((resolve) => {
      let said = "";
      http.get(`${at}/events`, { headers: { cookie }, agent: false }, (answer) => answer.setEncoding("utf8").on("data", (part) => (said += part).includes("two") && (answer.destroy(), resolve(said))));
    });
    expect(heard).toBe("data: one\n\ndata: two\n\n");

    const socket = new WebSocket(`${at.replace("http", "ws")}/hot`, "vite-hmr", { headers: { cookie, origin: at } });
    const said: string[] = [];
    await new Promise<void>((resolve) => socket.on("message", (text) => {
      said.push(String(text));
      if (said.length === 1) socket.send("hello");
      else resolve();
    }));
    expect(said).toEqual([`${site.url} vite-hmr`, "heard hello"]);
    // It ends with the device.
    const closed = new Promise((resolve) => socket.on("close", resolve));
    ports.putOut("phone");
    await closed;
    const stranger = new WebSocket(`${at.replace("http", "ws")}/hot`);
    expect(await new Promise((resolve) => stranger.on("error", (error) => resolve(error.message)))).toContain("403");
    sockets.close();
  });

  it("says so when nothing answers there", async () => {
    const site = await serve((_req, res) => res.end("here"));
    const ports = new Ports("127.0.0.1");
    const { get } = await comeIn(ports, site.url);
    site.server.closeAllConnections();
    await new Promise((done) => site.server.close(done));
    const { status, body } = await get("/");
    expect(status).toBe(502);
    expect(body).toContain(`Nothing answers at ${new URL(site.url).host}`);
    await expect(ports.open(placeOf(site.url)!, "phone")).rejects.toThrow("Nothing answers at localhost:");
  });

  it("speaks TLS to either side where that is asked for", async () => {
    const certificate = selfSigned("studio.tail1234.ts.net");
    const site = await serve((_req, res) => res.writeHead(200, { "Set-Cookie": "a=1; Secure; SameSite=None" }).end("behind TLS"), certificate);
    const ports = new Ports("127.0.0.1");
    ports.install(certificate);
    const { first, get } = await comeIn(ports, site.url, "phone", "https");
    expect(String(first.headers["set-cookie"])).toMatch(/; Secure$/);
    expect(await get("/")).toMatchObject({ body: "behind TLS", headers: { "set-cookie": ["a=1; Secure; SameSite=None"] } });
  });
});
