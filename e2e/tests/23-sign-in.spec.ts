import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { Agents } from "../helpers/agents";
import { Client, freePort, TestServer } from "../helpers/server";
import { onWindows } from "../helpers/shell";
import { makeShop } from "../helpers/shop";
import { startMachine } from "../helpers/ssh";

/** What somebody who reaches the port can do. No browser: each test speaks to a real server. */

const PHONE = { device: { name: "iPhone", kind: "phone" } };
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
const answer = (client: Client, channel: string, data?: unknown) => client.invoke(channel, data).catch((error: Error) => `refused: ${error.message}`);
const status = (url: string, headers: Record<string, string> = {}, method = "GET") =>
  new Promise<number>((done, fail) => http.request(url, { method, headers }, (res) => done(res.resume().statusCode!)).on("error", fail).end());

let server: TestServer;
let clients: Client[] = [];
const connect = (...more: ConstructorParameters<typeof Client> extends [string, ...infer Rest] ? Rest : never) => {
  const client = new Client(server.url, ...more);
  clients.push(client);
  return client;
};
/** A device that has just been let in, and its token. */
async function letIn(about: object = PHONE) {
  const client = connect();
  const { token } = await client.signIn({ code: (await server.pair()).code, ...about });
  expect(token).toBeTruthy();
  return { client, token: token as string };
}
const startWith = async (env: NodeJS.ProcessEnv = {}) => (server = await TestServer.start(env));

test.afterEach(async () => {
  for (const client of clients) client.ws.terminate();
  clients = [];
  await server.end();
});

test.describe("The front door", () => {
  test.beforeEach(() => startWith());

  test("the page is for everybody, and nothing else is", async () => {
    const page = await (await fetch(server.url)).text();
    expect(page).toContain('id="root"');
    const script = /src="\.?(\/assets\/[^"]+\.js)"/.exec(page)![1];
    expect(await status(server.url + script)).toBe(200);

    const paths = ["/api", "/api/", "/api/ai-proxy", "/api/ai-proxy/v1/models", "/api/ai-proxy/", "/API/ai-proxy/v1/models", "/api/anything/else", "/api/ai-proxy/../secret"];
    for (const path of paths) {
      for (const method of ["GET", "POST", "PUT", "DELETE", "OPTIONS"]) expect(await status(server.url + path, {}, method), `${method} ${path}`).toBe(401);
      expect(await status(server.url + path, { "x-tron-token": "wrong" }), path).toBe(401);
      expect(await status(server.url + path, { "x-tron-token": "" }), path).toBe(401);
    }
  });

  test("a message before signing in ends the connection and does nothing", async () => {
    const mark = server.file("was-here");
    for (const first of [
      { type: "invoke", id: "1", channel: "file.writeFile", data: { filePath: mark, content: "x" } },
      { type: "invoke", id: "1", channel: "devices.code" },
      { type: "send", channel: "terminal.write", data: { id: "x", data: `touch '${mark}'\r` } },
      { type: "ping" },
      "not JSON",
      "null",
      "[]",
    ]) {
      const client = connect();
      await client.wait((m) => m.type === "signin");
      client.send(first);
      client.send({ type: "invoke", id: "2", channel: "file.writeFile", data: { filePath: mark, content: "x" } });
      expect(await client.untilClosed(), JSON.stringify(first)).toBe(true);
      expect(client.heard.map((m) => m.type)).toEqual(["signin"]);
    }
    expect(fs.existsSync(mark)).toBe(false);
  });

  test("messages that follow a refused sign-in do nothing", async () => {
    const mark = server.file("was-here");
    const client = connect();
    await client.wait((m) => m.type === "signin");
    client.send({ type: "signin", code: "AAAAAAAA" });
    for (let n = 0; n < 20; n++) client.send({ type: "invoke", id: `${n}`, channel: "file.writeFile", data: { filePath: mark, content: "x" } });
    expect(await client.untilClosed()).toBe(true);
    expect(client.heard.map((m) => m.type)).toEqual(["signin", "refused"]);
    expect(fs.existsSync(mark)).toBe(false);
  });

  test("no token, a wrong one and a strange one are refused", async () => {
    await letIn();
    const stored = JSON.parse(fs.readFileSync(server.file("devices.json"), "utf8"))[0];
    for (const first of [{}, { token: "" }, { token: "wrong" }, { token: stored.token }, { token: stored.id }, { token: ["a"] }, { token: { length: 1 } }, { token: null, code: 12345678 }, { code: { toUpperCase: 1 } }]) {
      const client = connect();
      expect(await client.signIn(first), JSON.stringify(first)).toEqual({ type: "refused", why: "removed" });
      expect(await client.untilClosed()).toBe(true);
    }
  });

  test("a huge first message is cut off, and so is somebody who says nothing", async () => {
    const huge = connect();
    await huge.wait((m) => m.type === "signin");
    huge.send(JSON.stringify({ type: "signin", code: "A".repeat(20_000_000) }));
    expect(await huge.untilClosed(2000)).toBe(true);
    expect(huge.heard).toHaveLength(1);

    // This one is short on its way, and huge once it is unpacked.
    const packed = connect();
    await packed.wait((m) => m.type === "signin");
    packed.send(JSON.stringify({ type: "signin", code: "A".repeat(4_000_000) }));
    expect(await packed.untilClosed(2000)).toBe(true);
    expect(packed.heard).toHaveLength(1);

    const silent = connect();
    await silent.wait((m) => m.type === "signin");
    expect(await silent.untilClosed(8000)).toBe(false);
    expect(await silent.untilClosed(4000)).toBe(true);
  });

  test("only so many strangers wait at once, and then others get in again", async () => {
    const { code } = await server.pair();
    const crowd = Array.from({ length: 60 }, () => connect());
    await expect.poll(() => crowd.filter((client) => client.closed).length).toBe(10);
    for (const client of crowd) client.close();
    await later(200);
    expect((await connect().signIn({ code, ...PHONE })).type).toBe("mode");
  });

  test("a code lets one device in, once, however fast others are", async () => {
    const { code } = await server.pair();
    const crowd = Array.from({ length: 8 }, () => connect());
    await Promise.all(crowd.map((client) => client.wait((m) => m.type === "signin")));
    for (const client of crowd) client.send({ type: "signin", code, ...PHONE });
    const answers = await Promise.all(crowd.map((client) => client.wait((m) => m.type === "mode" || m.type === "refused")));
    expect(answers.filter((m) => m.type === "mode")).toHaveLength(1);
    expect((JSON.parse(fs.readFileSync(server.file("devices.json"), "utf8")) as unknown[]).length).toBe(1);

    await later(1100);
    const again = await connect().signIn({ code });
    expect(again.type).toBe("refused");
    expect(["gone", "slow"]).toContain(again.why);
  });

  test("a page that has not heard the answer comes in with the key that it has made, and nobody else does", async () => {
    const { code } = await server.pair();
    const newToken = randomBytes(32).toString("base64url");
    const devices = () => JSON.parse(fs.readFileSync(server.file("devices.json"), "utf8")) as { id: string }[];
    for (let i = 0; i < 2; i++) expect(await connect().signIn({ code, newToken, ...PHONE })).toMatchObject({ type: "mode", token: newToken });
    expect(await connect().signIn({ newToken })).toMatchObject({ type: "mode", token: newToken });
    expect(await connect().signIn({ token: newToken })).toMatchObject({ type: "mode" });
    expect(devices()).toHaveLength(1);
    expect(await connect().signIn({ code, newToken: randomBytes(32).toString("base64url") })).toMatchObject({ type: "refused" });
    await later(1100);
    // One that could be guessed is not taken, and neither is one of before.
    for (const more of [{ newToken: "short" }, { newToken: { length: 43 } }, { token: "x".repeat(43) }]) {
      const { type, token } = await connect().signIn({ code: (await server.pair()).code, ...more, ...PHONE });
      expect(type).toBe("mode");
      expect(token).toMatch(/^[\w-]{43}$/);
      expect(token).not.toBe("x".repeat(43));
    }
  });

  test("a code can be typed in any form, a new one replaces the old, and it runs out", async () => {
    const first = (await server.pair()).code;
    const second = (await server.pair()).code;
    expect(await connect().signIn({ code: first })).toMatchObject({ type: "refused", why: "wrong" });
    await later(1100);
    expect((await connect().signIn({ code: ` ${second.slice(0, 4).toLowerCase()}-${second.slice(4)} ` })).type).toBe("mode");

    const third = (await server.pair()).code;
    const file = server.file("sign-in-code.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), until: Date.now() - 1 }));
    expect(await connect().signIn({ code: third })).toMatchObject({ type: "refused", why: "gone" });
    expect(fs.existsSync(file)).toBe(false);
  });

  test("whoever guesses waits longer each time, and ten wrong ones void the code", async () => {
    test.setTimeout(120_000);
    const { code } = await server.pair();
    expect((await connect().signIn({ code: "AAAAAAAA" })).why).toBe("wrong");
    // The right one has to wait as well, or somebody could tell it from a wrong one.
    const early = await connect().signIn({ code });
    expect(early).toMatchObject({ type: "refused", why: "slow" });
    expect(early.wait).toBeGreaterThan(0);

    const waits: number[] = [];
    const from = (n: number) => ({ headers: { "x-forwarded-for": `203.0.113.${n}` } });
    for (let n = 1; n <= 8; n++) expect((await connect(from(n)).signIn({ code: "AAAAAAAA" })).why).toBe("wrong");
    expect((await connect(from(9)).signIn({ code: "AAAAAAAA" })).why).toBe("gone");
    expect((await connect(from(10)).signIn({ code })).why).toBe("gone");

    for (let n = 0; n < 3; n++) {
      await later(1000 * 2 ** n + 50);
      expect((await connect().signIn({ code: "AAAAAAAA" })).why).toBe("gone");
      waits.push((await connect().signIn({ code: "AAAAAAAA" })).wait);
    }
    expect(waits).toEqual([2, 4, 8]);
  });

  test("codes and tokens stay out of the log and the files", async () => {
    const { code } = await server.pair();
    const before = server.output;
    await connect().signIn({ code: "WRNGCODE" });
    await later(1100);
    const client = connect();
    const { token } = await client.signIn({ code, device: { name: "Evil\u0007\n[Tron Web] a line of its own \u202e" + "x".repeat(200), kind: "nonsense" } });
    await client.invoke("devices.code");
    await later(300);

    const logged = server.output.slice(before.length);
    expect(logged).toMatch(/^\[Tron Web\] Evil \[Tron Web\] a line of its own x+ can use this computer now\.\n/);
    for (const secret of [code, token, "WRNGCODE"]) expect(logged).not.toContain(secret);
    for (const name of fs.readdirSync(server.file())) {
      if (!name.endsWith(".json")) continue;
      expect(fs.readFileSync(server.file(name), "utf8")).not.toContain(token);
      expect(fs.readFileSync(server.file(name), "utf8")).not.toContain(code);
      if (!onWindows) expect(fs.statSync(server.file(name)).mode & 0o777).toBe(0o600);
    }
    const [device] = await client.invoke("devices.list");
    expect(device.kind).toBe("computer");
    expect(device.name.length).toBe(40);
    expect(JSON.stringify(device)).not.toContain(JSON.parse(fs.readFileSync(server.file("devices.json"), "utf8"))[0].token);
  });

  test("a device cannot reach what another one has open, also after a restart", async () => {
    const owner = await letIn();
    const other = await letIn({ device: { name: "Safari on a Mac", kind: "computer" } });
    const { sessionId } = await owner.client.invoke("terminal.create", { cols: 80, rows: 24 });
    owner.client.send({ type: "send", channel: "terminal.write", data: { id: sessionId, data: `${onWindows ? "echo ('SEC' + 'RET')" : "printf 'SEC%s\\n' RET"}\r` } });
    await expect.poll(() => owner.client.invoke("terminal.getHistory", sessionId)).toContain("SECRET");

    const tryEverything = async (client: Client) => {
      const answers = [
        await answer(client, "terminal.create", { reconnectId: sessionId }),
        await answer(client, "terminal.sessionExists", sessionId),
        await answer(client, "terminal.getHistory", sessionId),
        await answer(client, "terminal.getPicture", { sessionId }),
        await answer(client, "terminal.getMissed", { sessionId, at: 0 }),
        await answer(client, "terminal.readHistory", { sessionId, lines: 50 }),
        await answer(client, "terminal.readHistory", sessionId),
        await answer(client, "terminal.getCwd", sessionId),
        await answer(client, "terminal.exec", { sessionId, command: "id" }),
        await answer(client, "terminal.execInTerminal", { sessionId, command: "id" }),
        await answer(client, "terminal.clearHistory", sessionId),
        await answer(client, "terminal.setHistory", { sessionId, history: "" }),
        await answer(client, "terminal.getCompletions", { sessionId, prefix: "e" }),
        await answer(client, "ssh.connect", { id: "p", sessionId, host: "127.0.0.1", port: 1, username: "x" }),
        await answer(client, "ssh.disconnect", sessionId),
        await answer(client, "ssh.forward.list", sessionId),
      ];
      expect(answers).toEqual(answers.map(() => "refused: That belongs to another device."));
      client.send({ type: "send", channel: "terminal.write", data: { id: sessionId, data: "echo INTRUDER\r" } });
      client.send({ type: "send", channel: "terminal.resize", data: { id: sessionId, cols: 1, rows: 1 } });
      client.send({ type: "send", channel: "terminal.close", data: sessionId });
      expect(await answer(client, "terminal.history.clearAll")).toEqual({ deletedCount: 0 });
      expect(JSON.stringify(client.heard)).not.toContain("SECRET");
    };
    await tryEverything(other.client);
    await later(300);
    expect(await owner.client.invoke("terminal.sessionExists", sessionId)).toBe(true);
    expect(await owner.client.invoke("terminal.getHistory", sessionId)).not.toContain("INTRUDER");

    // A program that is stopped on Windows does not get to say goodbye.
    await expect.poll(() => fs.readFileSync(server.file("terminal-history", `${sessionId}.txt`), "utf8")).toContain("SECRET");
    await server.stop();
    await server.start();
    const otherAgain = connect();
    expect((await otherAgain.signIn({ token: other.token })).type).toBe("mode");
    await tryEverything(otherAgain);
    const ownerAgain = connect();
    expect((await ownerAgain.signIn({ token: owner.token })).type).toBe("mode");
    expect(await ownerAgain.invoke("terminal.create", { reconnectId: sessionId })).toMatchObject({ sessionId, reconnected: false });
    expect(await ownerAgain.invoke("terminal.getHistory", sessionId)).toContain("SECRET");
  });

  test("ids that would lead to other files are refused", async () => {
    const { client } = await letIn();
    fs.writeFileSync(server.file("notes.txt"), "keep");
    for (const id of ["../notes", "a/b", "..", "x".repeat(100), { toString: 1 }]) {
      // Nobody answers these, so nothing may come of them, and the server goes on.
      for (const data of [id, { id, data: "x" }, { sessionId: id }]) client.send({ type: "send", channel: "terminal.write", data });
      for (const [channel, data] of [["terminal.create", { reconnectId: id }], ["terminal.create", { newId: id }], ["terminal.clearHistory", id], ["terminal.setHistory", { sessionId: id, history: "" }], ["ssh.connect", { id: "p", sessionId: id }]] as const) {
        if (typeof data === "object" && !("sessionId" in data) && !("reconnectId" in data) && !("newId" in data)) continue;
        expect(await answer(client, channel, data), `${channel} ${JSON.stringify(data).slice(0, 60)}`).toBe("refused: That is not a session.");
      }
    }
    const page = connect();
    const { page: given } = await page.signIn({ code: (await server.pair()).code, page: "../../../escape" });
    expect(given).toMatch(/^[\w-]+$/);
    expect(given).not.toContain("escape");
    await server.stop();
    expect(fs.readFileSync(server.file("notes.txt"), "utf8")).toBe("keep");
  });

  test("a removed device is out at once, with everything it had open", async () => {
    const lost = await letIn();
    const kept = await letIn({ device: { name: "Safari on a Mac", kind: "computer" } });
    await lost.client.invoke("config.write", { theme: "light" });
    const { sessionId } = await lost.client.invoke("terminal.create", {});
    const mark = server.file("still-running");
    lost.client.send({ type: "send", channel: "terminal.write", data: { id: sessionId, data: `${onWindows ? `while (1) { sleep -m 200; Get-Date > '${mark}' }` : `while sleep 0.2; do date > '${mark}'; done`}\r` } });
    await expect.poll(() => fs.existsSync(mark), { timeout: 10_000 }).toBe(true);

    const upstream = await freePort();
    const slow = http.createServer((_req, res) => void res.write("data: 1\n\n")).listen(upstream, "127.0.0.1");
    const stream = await fetch(`${server.url}/api/ai-proxy/v1/chat`, { headers: { "x-tron-token": lost.token, "x-target-base": `http://127.0.0.1:${upstream}` } });
    const reader = stream.body!.getReader();
    await reader.read();

    const [device, other] = await kept.client.invoke("devices.list");
    expect(device).toMatchObject({ name: "iPhone", kind: "phone", isHere: true, isAsking: false, sessions: 1 });
    expect(other).toMatchObject({ isAsking: true, sessions: 0 });
    expect(await kept.client.invoke("devices.remove", device.id)).toBe(true);
    // Whatever it still has to say is not heard.
    lost.client.send({ type: "invoke", id: "late", channel: "terminal.create", data: {} });
    lost.client.send({ type: "invoke", id: "late2", channel: "devices.code" });

    await lost.client.wait((m) => m.type === "refused" && m.why === "removed");
    expect(await lost.client.untilClosed()).toBe(true);
    expect(lost.client.heard.some((m) => String(m.id).startsWith("late"))).toBe(false);
    await expect(reader.read().then(({ done }) => done, () => true)).resolves.toBe(true);
    slow.closeAllConnections();
    slow.close();

    await later(500);
    fs.rmSync(mark, { force: true });
    await later(700);
    expect(fs.existsSync(mark)).toBe(false);
    expect(fs.existsSync(server.file("web", device.id))).toBe(false);
    expect(await status(`${server.url}/api/ai-proxy/v1/models`, { "x-tron-token": lost.token })).toBe(401);
    expect(await connect().signIn({ token: lost.token })).toEqual({ type: "refused", why: "removed" });
    expect(await kept.client.invoke("devices.list")).toHaveLength(1);
    expect(await kept.client.invoke("devices.remove", device.id)).toBe(false);
  });

  test("the api passes requests on without the token", async () => {
    const { token } = await letIn();
    const seen: http.IncomingHttpHeaders[] = [];
    const port = await freePort();
    const model = http.createServer((req, res) => (seen.push(req.headers), res.end("{}"))).listen(port, "127.0.0.1");
    const headers = { "x-tron-token": token, "x-target-base": `http://127.0.0.1:${port}` };
    expect(await status(`${server.url}/api/ai-proxy/v1/models`, headers)).toBe(200);
    expect(JSON.stringify(seen[0])).not.toContain(token);
    expect(await status(`${server.url}/api/ai-proxy/v1/models`, { "x-tron-token": token })).toBe(400);
    expect(await status(`${server.url}/api/other`, headers)).toBe(404);
    expect(await status(`${server.url}/api/ai-proxy/v1/models`, { ...headers, origin: "https://example.com" })).toBe(403);
    model.close();
  });

  test("a request with many pictures gets to the model as it is", async () => {
    const { token } = await letIn();
    const body = Buffer.alloc(12 * 1024 * 1024, "é");
    let heard = Buffer.alloc(0);
    const model = http.createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (part) => parts.push(part)).on("end", () => ((heard = Buffer.concat(parts)), res.end("{}")));
    });
    const port = await freePort();
    model.listen(port, "127.0.0.1");
    const answered = await fetch(`${server.url}/api/ai-proxy/v1/chat/completions`, { method: "POST", headers: { "x-tron-token": token, "x-target-base": `http://127.0.0.1:${port}`, "content-type": "application/json" }, body });
    expect(answered.status).toBe(200);
    expect(heard.equals(body)).toBe(true);
    model.close();
  });

  test("a file is kept for the device that sends it, and only for its own sessions", async () => {
    const owner = await letIn();
    const other = await letIn({ device: { name: "Safari on a Mac", kind: "computer" } });
    const { sessionId } = await owner.client.invoke("terminal.create", { cols: 80, rows: 24 });
    const bytes = Buffer.from([0x00, 0xff, 0x0d, 0x0a, 0x80]);
    const address = `${server.url}/api/keep?${new URLSearchParams({ sessionId, name: "it's 价格.png" })}`;
    const answered = await fetch(address, { method: "POST", headers: { "x-tron-token": owner.token }, body: bytes });
    const { path: kept } = (await answered.json()) as { path: string };
    expect(path.basename(kept)).toBe("it's 价格.png");
    expect([...fs.readFileSync(kept)]).toEqual([0x00, 0xff, 0x0d, 0x0a, 0x80]);
    expect(await status(address, { "x-tron-token": "nobody" }, "POST")).toBe(401);
    expect(await status(address, { "x-tron-token": other.token }, "POST")).toBe(403);
  });

  test("pages from the internet do not get to the door", async () => {
    const client = connect({ headers: { origin: "https://example.com" } });
    expect(await client.untilClosed()).toBe(true);
    expect(client.heard).toEqual([]);
  });

  test("a Tron that cannot sign in is told so in words", async () => {
    const mark = server.file("was-here");
    const app = connect({ query: "?token=old-client", headers: { origin: "file://" } });
    expect(await app.wait((m) => m.type === "mode")).toMatchObject({ mode: "local", sshOnly: false });
    expect(await answer(app, "terminal.create", {})).toMatch(/^refused: Only devices that are signed in can use .+\. Update Tron on this computer to sign in\.$/);
    expect(await answer(app, "file.writeFile", { filePath: mark, content: "x" })).toContain("refused: Only devices");
    app.send({ type: "ping" });
    await app.wait((m) => m.type === "pong");

    const page = connect({ query: "?token=old-client", headers: { origin: server.url } });
    await page.wait((m) => m.type === "mode");
    expect(await page.invoke("terminal.create", { reconnectId: "s-1" })).toEqual({ sessionId: "s-1", reconnected: false });
    expect((await page.wait((m) => m.channel === "terminal.incomingData")).data.data).toContain("Load this page again to sign in.");
    expect(await answer(page, "terminal.getHistory", "s-1")).toContain("refused: There is a new version");
    page.send({ type: "send", channel: "terminal.write", data: { id: "s-1", data: `touch '${mark}'\r` } });
    await later(500);
    expect(fs.existsSync(mark)).toBe(false);
    expect(await page.untilClosed(1)).toBe(false);
  });
});

test.describe("Tabs", () => {
  test.beforeEach(() => startWith());

  const open = async (token: string, more: object) => {
    const client = connect();
    const { page, type } = await client.signIn({ token, ...more });
    expect(type).toBe("mode");
    return { client, page: page as string };
  };

  test("loading a page again brings its sessions back, and a second tab has its own", async () => {
    const { client: first, token } = await letIn({ ...PHONE, visit: "1" });
    const { page } = first.heard.find((m) => m.type === "mode")!;
    const { sessionId } = await first.invoke("terminal.create", {});
    await first.invoke("sessions.write", { _layout: { of: "first" } });

    const second = await open(token, { visit: "2" });
    expect(second.page).not.toBe(page);
    expect(await second.client.invoke("sessions.read")).toBe(null);
    await second.client.invoke("sessions.write", { _layout: { of: "second" } });

    // The first tab is loaded again. Its old socket may still be closing.
    first.close();
    const again = await open(token, { page, visit: "3" });
    expect(again.page).toBe(page);
    expect(await again.client.invoke("sessions.read")).toEqual({ _layout: { of: "first" } });
    expect(await again.client.invoke("terminal.create", { reconnectId: sessionId })).toEqual({ sessionId, reconnected: true });

    // "Duplicate tab" copies what the tab remembers, also its page.
    const copy = await open(token, { page, visit: "4" });
    expect([page, second.page]).not.toContain(copy.page);
    expect(again.client.closed).toBe(null);
    // The same tab after the network was away takes its page at once.
    const back = await open(token, { page, visit: "3" });
    expect(back.page).toBe(page);
    expect(await again.client.untilClosed()).toBe(true);
    expect(copy.client.closed).toBe(null);
  });

  test("a new tab gets the page of a closed one", async () => {
    const { client: first, token } = await letIn({ ...PHONE, visit: "1" });
    const { page } = first.heard.find((m) => m.type === "mode")!;
    await first.invoke("terminal.create", {});
    await first.invoke("sessions.write", { _layout: { of: "first" } });
    const second = await open(token, { visit: "2" });
    await second.client.invoke("sessions.write", { _layout: { of: "second" } });

    first.close();
    await first.untilClosed();
    expect((await open(token, { visit: "3" })).page).toBe(page);

    // Nothing runs after a restart, so it is the page that was used last.
    await later(50);
    await server.stop();
    const past = (name: string, seconds: number) => fs.utimesSync(name, new Date(Date.now() - seconds * 1000), new Date(Date.now() - seconds * 1000));
    const [device] = fs.readdirSync(server.file("web"));
    past(server.file("web", device, "pages", `${page}.json`), 500);
    past(server.file("web", device, "pages", `${second.page}.json`), 100);
    await server.start();
    expect((await open(token, { visit: "4" })).page).toBe(second.page);
    expect([page, second.page]).not.toContain((await open(token, { visit: "5" })).page);
  });

  test("a browser finds what it had before there was signing in", async () => {
    await server.stop();
    const client = "0b1c-old-client";
    fs.writeFileSync(server.file("web-configs.json"), JSON.stringify({ [client]: { theme: "light" }, other: { theme: "dark" } }));
    fs.writeFileSync(server.file("web-sessions.json"), JSON.stringify({ [client]: { _layout: { of: "before" } } }));
    fs.mkdirSync(server.file("terminal-history"), { recursive: true });
    fs.writeFileSync(server.file("terminal-history", "s-old.txt"), "what it showed");
    await server.start();

    const phone = connect({ query: `?v=2&token=${client}` });
    const { page, token } = await phone.signIn({ code: await server.firstCode(), ...PHONE });
    expect(page).toBe("main");
    expect(await phone.invoke("sessions.read")).toEqual({ _layout: { of: "before" } });
    expect(await phone.invoke("config.read")).toEqual({ theme: "light" });
    expect(await phone.invoke("terminal.create", { reconnectId: "s-old" })).toMatchObject({ sessionId: "s-old", reconnected: false });
    expect(await phone.invoke("terminal.getHistory", "s-old")).toContain("what it showed");
    expect(token).toBeTruthy();

    // It cannot be taken a second time.
    const thief = connect({ query: `?v=2&token=${client}` });
    await thief.signIn({ code: (await server.pair()).code });
    expect(await thief.invoke("config.read")).toBe(null);
  });
});

test.describe("Other ways in", () => {
  test("a password", async () => {
    await startWith({ TRON_PASSWORD: "correct horse" });
    expect(server.output).not.toContain("correct horse");
    const client = connect();
    expect(await client.wait((m) => m.type === "signin")).toMatchObject({ needs: "password" });
    expect((await client.signIn({ code: "correct horsf" })).why).toBe("wrong");
    await later(1100);
    const phone = connect();
    const { token, devices } = await phone.signIn({ code: "correct horse", ...PHONE });
    expect(token).toBeTruthy();
    expect(devices).toBe(true);
    // A terminal does not tell it.
    const { sessionId } = await phone.invoke("terminal.create", {});
    const { stdout } = await phone.invoke("terminal.execInTerminal", { sessionId, command: onWindows ? "dir env: | Out-String -Width 4096" : "env" });
    expect(stdout).toMatch(/PATH/i);
    expect(stdout).not.toContain("correct horse");
    // Somebody who is in can let in the next one without telling the password.
    const { code } = await phone.invoke("devices.code");
    const byCode = connect();
    const { token: second } = await byCode.signIn({ code, ...PHONE });
    expect(second).toBeTruthy();

    // Another password signs out who came in with the old one.
    await server.stop();
    await server.start({ TRON_PASSWORD: "something else" });
    expect((await connect().signIn({ token })).why).toBe("removed");
    expect((await connect().signIn({ token: second })).type).toBe("mode");
    await server.stop();
    await server.start({ TRON_PASSWORD: "" });
    expect((await connect().signIn({ token })).why).toBe("removed");
  });

  test("a password is not guessed from many places at once", async () => {
    await startWith({ TRON_PASSWORD: "correct horse" });
    for (let n = 1; n <= 30; n++) expect((await connect({ headers: { "x-forwarded-for": `203.0.113.${n}` } }).signIn({ code: `guess ${n}` })).why).toBe("wrong");
    const next = await connect({ headers: { "x-forwarded-for": "203.0.113.200" } }).signIn({ code: "correct horse" });
    expect(next).toMatchObject({ type: "refused", why: "slow" });
    expect(next.wait).toBeGreaterThan(30);
  });

  test("a gateway stays open, or asks for its password", async () => {
    await startWith({ TRON_MODE: "gateway" });
    expect(server.output).toContain("Whoever reaches this port can use the gateway.");
    const old = connect({ query: "?token=someone" });
    expect(await old.wait((m) => m.type === "mode")).toMatchObject({ mode: "gateway", sshOnly: true });
    await old.invoke("config.write", { theme: "light" });
    expect(await old.invoke("config.read")).toEqual({ theme: "light" });
    expect(await answer(old, "terminal.create", {})).toContain("refused: Not available in SSH-only mode");

    const client = connect({ query: "?v=2&token=somebody" });
    expect(await client.wait((m) => m.type === "signin")).toEqual({ type: "signin", needs: null, app: false });
    const mode = await client.signIn({ visit: "1" });
    expect(mode).toMatchObject({ type: "mode", mode: "gateway", devices: false });
    expect(await answer(client, "devices.list")).toContain("refused:");
    expect(await answer(client, "devices.code")).toContain("refused:");
    expect(await status(`${server.url}/api/ai-proxy/v1/models`)).toBe(400);

    await server.stop();
    await server.start({ TRON_PASSWORD: "correct horse" });
    expect(await status(`${server.url}/api/ai-proxy/v1/models`)).toBe(401);
    expect(await answer(await (async () => { const c = connect({ query: "?token=someone" }); await c.wait((m) => m.type === "mode"); return c; })(), "config.read")).toContain("refused:");
    const guest = connect();
    const { token } = await guest.signIn({ code: "correct horse" });
    expect(token).toBeTruthy();
    // One user of a gateway does not see the others.
    expect(await answer(guest, "devices.list")).toContain("refused:");
    expect(await answer(guest, "devices.remove", "x")).toContain("refused:");
    expect((await server.pair()).code).toBe("");
  });

  test("a gateway opens files where its SSH sessions are, and none of its own", async () => {
    test.skip(onWindows, "The other computer needs a Unix shell, and it is this one");
    await startWith({ TRON_MODE: "gateway" });
    const machine = await startMachine("$ ");
    machine.write("notes.txt", "far away");
    const client = connect();
    await client.signIn({ visit: "1" });
    const file = { filePath: machine.at("notes.txt") };
    expect(await answer(client, "file.readFile", file)).toContain("refused: Only SSH sessions");
    expect(await answer(client, "file.readFile", { ...file, sessionId: "someone" })).toContain("refused: Only SSH sessions");
    expect(await answer(client, "file.saveTempImage", { name: "a.txt", base64: "" })).toContain("refused: Only SSH sessions");
    // Nobody can tell there who asks beside the socket.
    expect(await status(`${server.url}/api/keep?name=a.txt`, {}, "POST")).toBe(403);
    const host = { host: "127.0.0.1", port: Number(machine.address.split(":")[1]), username: "sam" };
    const fingerprint = await client.invoke("ssh.inspectHost", host);
    const { sessionId } = await client.invoke("ssh.connect", { ...host, id: "far", name: "", authMethod: "agent", fingerprint });
    expect(await client.invoke("file.readFile", { ...file, sessionId })).toEqual({ success: true, content: "far away" });
    expect(await client.invoke("file.listDir", { dirPath: "~", sessionId })).toMatchObject({ path: machine.home, contents: [{ name: "notes.txt" }] });
    const kept: string = await client.invoke("file.saveTempImage", { sessionId, name: "photo.png", base64: Buffer.from("far").toString("base64") });
    expect(fs.readFileSync(kept, "utf8")).toBe("far");
    expect(kept.startsWith(machine.home)).toBe(true);
    // Another user of the gateway does not get there.
    const other = connect();
    await other.signIn({ visit: "2" });
    expect(await answer(other, "file.readFile", { ...file, sessionId })).toContain("refused:");
    await machine.leave();
    // The gateway hears of it a moment later.
    await expect.poll(async () => JSON.stringify(await answer(client, "file.readFile", { ...file, sessionId }))).toContain("refused: Only SSH sessions");
    await machine.stop();
  });

  test("a gateway shows what has changed where its SSH sessions are, to nobody else, and nothing of its own", async () => {
    test.skip(onWindows, "The other computer needs a Unix shell, and it is this one");
    await startWith({ TRON_MODE: "gateway" });
    const machine = await startMachine("$ ", undefined, true);
    const shop = makeShop(new Agents(machine.home));
    const [client, other] = [connect(), connect()];
    await client.signIn({ visit: "1" });
    await other.signIn({ visit: "2" });
    const host = { host: "127.0.0.1", port: Number(machine.address.split(":")[1]), username: "sam" };
    const fingerprint = await client.invoke("ssh.inspectHost", host);
    const { sessionId } = await client.invoke("ssh.connect", { ...host, id: "far", name: "", authMethod: "agent", fingerprint });
    expect(await answer(client, "changes", { sessionId: "someone", call: "summary" })).toContain("refused: Only SSH sessions");
    client.send({ type: "send", channel: "terminal.write", data: { id: sessionId, data: "cd Projects/shop\r" } });
    await expect.poll(() => client.invoke("changes", { sessionId, call: "summary" }), { timeout: 15_000 }).toEqual({ value: { top: shop, branch: "main", files: 2, added: 2, removed: 1 } });
    expect(await client.invoke("changes", { sessionId, call: "read", names: ["src/notes.md"] })).toMatchObject({ value: { files: [{ path: "src/notes.md", kind: "A", hunks: [{ lines: ["+Not done yet"] }] }] } });
    expect(await client.invoke("changes", { sessionId, call: "lines", path: "../../../secret", start: 1, count: 9 })).toEqual({ why: "gone" });
    // Copies and undo work on files of this computer.
    for (const call of ["makeCopy", "throwAway", "letGo", "undo", "bringBack"]) expect(await client.invoke("changes", { sessionId, call, path: "/", name: "x", id: "x" })).toEqual({ why: "failed" });
    for (const call of ["summary", "read"]) expect(await answer(other, "changes", { sessionId, call })).toContain("refused:");
    await machine.stop();
  });

  test("no signing in at all, when somebody wants that", async () => {
    await startWith({ TRON_OPEN: "1" });
    expect(server.output).toContain("Signing in is switched off (TRON_OPEN)");
    expect(server.output).not.toContain("npm run pair");
    const old = connect({ query: "?token=someone" });
    await old.wait((m) => m.type === "mode");
    expect(await old.invoke("terminal.create", {})).toMatchObject({ reconnected: false });

    await server.stop();
    await server.start({ TRON_OPEN: "1", TRON_PASSWORD: "correct horse" });
    expect(server.output).toContain("TRON_OPEN has no effect");
    expect((await connect().wait((m) => m.type === "signin")).needs).toBe("password");
  });

  test("a server that no device can use shows a code, and one that has a device does not", async () => {
    await startWith();
    const code = await server.firstCode();
    const client = connect();
    const { token } = await client.signIn({ code });
    expect(token).toBeTruthy();
    await server.stop();
    await server.start();
    await later(500);
    expect(server.output).not.toMatch(/#[A-Z0-9]{8}/);
    expect((await connect().signIn({ token })).type).toBe("mode");
  });
});
