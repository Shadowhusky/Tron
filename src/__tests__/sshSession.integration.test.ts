import { createHash } from "crypto";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { Server, utils, type Connection, type ServerChannel } from "ssh2";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { sshKey } from "./fixtures/sshKeys";

interface Session {
  connect(config: Record<string, unknown>, cols: number, rows: number): Promise<void>;
  onData(listener: (data: string) => void): void;
  onExit(listener: () => void): void;
  pause(): void;
  resume(): void;
  kill(): void;
  exec(command: string, timeout?: number): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "tron-ssh-"));
const hostKey = sshKey();
let server: Server;
let shell: ServerChannel;
let connection: Connection;
let ended = false;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  vi.spyOn(os, "homedir").mockReturnValue(home);
  server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    connection = client;
    client.on("error", () => {});
    client.on("authentication", (ctx) => ctx.accept());
    client.on("session", (accept) => {
      const session = accept();
      session.on("pty", (ok) => ok?.());
      session.on("shell", (ok) => {
        shell = ok();
        shell.write("Welcome\r\n$ ");
      });
      session.on("exec", async (ok, _reject, { command }) => {
        const channel = ok();
        channel.on("error", () => {});
        channel.on("close", () => (ended = true)).resume();
        if (command === "forever") return void channel.write("still here");
        const text = Buffer.from("价格 é");
        for (const [stream, at] of [[channel, 1], [channel.stderr, 8]] as const) {
          stream.write(text.subarray(0, at));
          await pause(20);
          stream.write(text.subarray(at));
        }
        channel.exit(3);
        channel.end();
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(() => {
  server.close();
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});

async function connect(): Promise<Session> {
  const key = utils.parseKey(hostKey.public);
  if (key instanceof Error) throw key;
  const { SSHSession } = await vi.importActual<{ SSHSession: new () => Session }>("../../server/handlers/ssh");
  const session = new SSHSession();
  await session.connect(
    {
      id: "test",
      name: "test",
      host: "127.0.0.1",
      port: (server.address() as net.AddressInfo).port,
      username: "sam",
      authMethod: "password",
      password: "x",
      fingerprint: `SHA256:${createHash("sha256").update(key.getPublicSSH()).digest("base64").replace(/=+$/, "")}`,
    },
    80,
    24,
  );
  return session;
}

it("keeps what a machine says before anyone listens", async () => {
  const session = await connect();
  await pause(50);

  let seen = "";
  session.onData((data) => { seen += data; });
  expect(seen).toBe("Welcome\r\n$ ");

  shell.write("ls");
  await vi.waitFor(() => expect(seen).toBe("Welcome\r\n$ ls"));
  session.kill();
});

it("puts a character together that arrives in two packets", async () => {
  const session = await connect();
  let seen = "";
  session.onData((data) => { seen += data; });
  const bytes = Buffer.from("你好");
  shell.write(bytes.subarray(0, 4));
  await pause(30);
  shell.write(bytes.subarray(4));
  await vi.waitFor(() => expect(seen.endsWith("$ 你好")).toBe(true));
  session.kill();
});

it("makes the other machine wait, and still delivers everything when the connection breaks meanwhile", async () => {
  const session = await connect();
  let seen = 0;
  let last = "";
  let ended = false;
  session.onData((data) => { seen += data.length; last = data.slice(-9); });
  session.onExit(() => { ended = true; });
  await vi.waitFor(() => expect(seen).toBeGreaterThan(0));

  session.pause();
  const before = seen;
  for (let i = 0; i < 200; i++) shell.write("y".repeat(1000));
  shell.write("last word");
  await pause(100);
  expect(seen).toBe(before);

  connection.end();
  await vi.waitFor(() => expect(ended).toBe(true));
  expect(seen).toBe(before + 200_009);
  expect(last).toBe("last word");
});

it("puts letters that arrive in two halves back together", async () => {
  const session = await connect();
  expect(await session.exec("cat prices.txt")).toEqual({ stdout: "价格 é", stderr: "价格 é", exitCode: 3 });
  session.kill();
});

it("ends a command that takes too long, also on the machine", async () => {
  const session = await connect();
  ended = false;
  await expect(session.exec("forever", 150)).rejects.toThrow("timed out");
  await vi.waitFor(() => expect(ended).toBe(true));
  session.kill();
});
