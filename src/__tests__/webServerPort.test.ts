import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { isPackaged: true, getPath: () => "/nowhere", getVersion: () => "0" },
  ipcMain: { handle: (channel: string, run: (...args: unknown[]) => unknown) => handlers.set(channel, run) },
}));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

import { programName, registerWebServerHandlers, stopWebServerSync } from "../../electron/ipc/web-server";

const ask = (channel: string, ...args: unknown[]) => handlers.get(channel)!(null, ...args);
registerWebServerHandlers();

const started: ChildProcess[] = [];
const node = (code: string) => {
  const child = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "ignore"] });
  started.push(child);
  return new Promise<{ child: ChildProcess; said: string }>((done) => child.stdout!.once("data", (d) => done({ child, said: String(d).trim() })));
};
const alive = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;
const moment = () => new Promise((done) => setTimeout(done, 400));

afterEach(() => started.splice(0).forEach((child) => child.kill("SIGKILL")));

/** A server of ours, which answers "tron", under resources of its own. */
function fakeServer() {
  const resources = fs.mkdtempSync(path.join(os.tmpdir(), "tron-server-"));
  const server = path.join(resources, "app.asar.unpacked", "dist-server", "index.js");
  fs.mkdirSync(path.dirname(server), { recursive: true });
  fs.writeFileSync(server, `const port = Number(process.env.TRON_PORT); require("http").createServer((q, a) => a.end("tron")).listen(port, process.env.TRON_HOST, () => process.send({ type: "ready", port }))`);
  Object.assign(process, { resourcesPath: resources });
  return resources;
}

const LISTENER = `const s = require("net").createServer(() => {}); s.listen(Number(process.env.PORT) || 0, "127.0.0.1", () => console.log(s.address().port))`;

it("takes the next port when another program has this one, and quitting leaves that program and its visitors alone", async () => {
  const resources = fakeServer();
  const { child: listener, said: port } = await node(LISTENER);
  const { child: client } = await node(`require("net").connect(${port}, "127.0.0.1", () => console.log("in"))`);
  const { success, port: ours } = (await ask("webServer.start", Number(port), false)) as { success: boolean; port: number };
  expect([success, ours > Number(port)]).toEqual([true, true]);
  expect(await (await fetch(`http://127.0.0.1:${ours}`)).text()).toBe("tron");

  stopWebServerSync();
  await moment();
  expect([alive(listener), alive(client)]).toEqual([true, true]);
  await expect(fetch(`http://127.0.0.1:${ours}`)).rejects.toThrow();
  fs.rmSync(resources, { recursive: true, force: true });
});

it("keeps the port that the devices know when whoever had it is just closing", async () => {
  const resources = fakeServer();
  // It is gone as soon as somebody looks whether it is there.
  const { said: port } = await node(LISTENER.replace("() => {}", "() => process.exit()"));
  expect(await ask("webServer.start", Number(port), false)).toEqual({ success: true, port: Number(port) });
  stopWebServerSync();
  await moment();
  fs.rmSync(resources, { recursive: true, force: true });
});

it.skipIf(process.platform === "win32")("says who holds a port, and after a yes stops only the program that listens on it", async () => {
  const { child: listener, said: port } = await node(LISTENER);
  const { child: client } = await node(`const c = require("net").connect(${port}, "127.0.0.1", () => console.log("in")); c.on("close", () => {}); c.on("error", () => {}); setInterval(() => {}, 1000)`);
  expect(await ask("webServer.checkPort", Number(port))).toEqual({ available: false, by: "node" });
  expect(await ask("webServer.killPort", Number(port))).toEqual({ success: true });
  await moment();
  expect([alive(listener), alive(client)]).toEqual([false, true]);
});

it("sees that a port is taken when only the other address family answers on it", async () => {
  const server = net.createServer();
  await new Promise<void>((done) => server.listen({ port: 0, host: "::1", ipv6Only: true }, done));
  const { port } = server.address() as net.AddressInfo;
  expect(await ask("webServer.checkPort", port)).toMatchObject({ available: false });
  server.close();
});

it("names a program the way people know it", () => {
  expect(programName("/Applications/Foo Bar.app/Contents/MacOS/Foo --x")).toBe("Foo Bar");
  expect(programName("/usr/bin/python3 -m http.server")).toBe("python3");
  expect(programName("node.exe")).toBe("node.exe");
});
