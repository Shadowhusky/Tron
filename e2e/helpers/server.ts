import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const freePort = () =>
  new Promise<number>((done) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => done(port));
    });
  });

const NOT_FOR_TESTS = ["TRON_PASSWORD", "TRON_OPEN", "TRON_MODE", "TRON_SSH_ONLY", "TRON_ORIGINS", "TRON_DESKTOP", "ELECTRON_RUN_AS_NODE", "ZDOTDIR"];

/** A server without the app, with a home of its own. */
export class TestServer {
  readonly home = fs.mkdtempSync(path.join(os.tmpdir(), "tron-door-test-"));
  readonly port: number;
  output = "";
  #process: ChildProcess | null = null;
  #env: NodeJS.ProcessEnv;

  private constructor(port: number, env: NodeJS.ProcessEnv) {
    this.port = port;
    this.#env = { ...process.env, ...Object.fromEntries(NOT_FOR_TESTS.map((name) => [name, undefined])), HOME: this.home, TRON_TEST_TAILSCALE: path.join(this.home, "no-tailscale"), TRON_HOST: "127.0.0.1", TRON_PORT: String(port), ...env };
  }

  static async start(env: NodeJS.ProcessEnv = {}, port?: number) {
    const server = new TestServer(port ?? (await freePort()), env);
    await server.start();
    return server;
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  file = (...names: string[]) => path.join(this.home, ".tron", ...names);

  async start(env: NodeJS.ProcessEnv = {}) {
    this.output = "";
    const child = spawn(process.execPath, ["dist-server/index.js"], { cwd: root, env: { ...this.#env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    this.#process = child;
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (this.output += data));
    for (const until = Date.now() + 10_000; !this.output.includes("Server running"); await new Promise((r) => setTimeout(r, 25))) {
      if (child.exitCode !== null || Date.now() > until) throw new Error(`The server did not start:\n${this.output}`);
    }
  }

  /** The code in the log of a server that no device can use yet. */
  async firstCode() {
    for (const until = Date.now() + 5000; Date.now() < until; await new Promise((r) => setTimeout(r, 20))) {
      const code = /#([A-Z0-9]{8})$/m.exec(this.output)?.[1];
      if (code) return code;
    }
    throw new Error(`No code in the log:\n${this.output}`);
  }

  async stop(signal: NodeJS.Signals = "SIGTERM") {
    const child = this.#process;
    this.#process = null;
    if (!child || child.exitCode !== null) return;
    child.kill(signal);
    await once(child, "exit");
  }

  /** What `npm run pair` prints, and the code in it. */
  async pair() {
    const child = spawn(process.execPath, ["dist-server/pair.js"], { cwd: root, env: this.#env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    await once(child, "exit");
    return { output, code: /#([A-Z0-9]{8})$/m.exec(output)?.[1] ?? "" };
  }

  /** The address a QR code would open: the page, signed in with a new code. */
  async invite(query = "") {
    return `${this.url}/${query}#${(await this.pair()).code}`;
  }

  async end() {
    await this.stop();
    fs.rmSync(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Message = Record<string, any>;

/** The other end of the socket, as Tron itself or somebody who means harm would use it. */
export class Client {
  readonly heard: Message[] = [];
  closed: { code: number } | null = null;
  readonly ws: WebSocket;
  #asked = 0;

  constructor(url: string, { query = "?v=2", headers = {} }: { query?: string; headers?: Record<string, string> } = {}) {
    this.ws = new WebSocket(`${url.replace("http", "ws")}/ws${query}`, { headers });
    this.ws.on("message", (raw) => this.heard.push(JSON.parse(String(raw))));
    this.ws.on("close", (code) => (this.closed = { code }));
    this.ws.on("error", () => (this.closed ??= { code: 0 }));
  }

  send = (message: unknown) => this.ws.send(typeof message === "string" ? message : JSON.stringify(message));

  async wait(what: (message: Message) => unknown, ms = 5000): Promise<Message> {
    for (const until = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 10))) {
      const found = this.heard.find(what);
      if (found) return found;
      if (Date.now() > until) throw new Error(`Not heard within ${ms} ms. Heard: ${JSON.stringify(this.heard).slice(0, 600)}, closed: ${JSON.stringify(this.closed)}`);
    }
  }

  async untilClosed(ms = 5000) {
    for (const until = Date.now() + ms; !this.closed; await new Promise((r) => setTimeout(r, 10))) if (Date.now() > until) return false;
    return true;
  }

  /** Answers with `mode` for a device that got in, and with `refused` for one that did not. */
  async signIn(first: Message = {}) {
    await this.wait((m) => m.type === "signin");
    this.send({ type: "signin", ...first });
    return this.wait((m) => m.type === "mode" || m.type === "refused");
  }

  async invoke(channel: string, data?: unknown) {
    const id = `ask-${++this.#asked}`;
    this.send({ type: "invoke", id, channel, data });
    const { result, error } = await this.wait((m) => m.type === "invoke-response" && m.id === id, 15_000);
    if (error) throw new Error(error);
    return result;
  }

  close = () => this.ws.close();
}
