import { createHash } from "crypto";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { Server, utils, type ServerChannel } from "ssh2";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

interface Session {
  connect(config: Record<string, unknown>, cols: number, rows: number): Promise<void>;
  onData(listener: (data: string) => void): void;
  kill(): void;
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "tron-ssh-"));
const hostKey = utils.generateKeyPairSync("ed25519");
let server: Server;
let shell: ServerChannel;

beforeAll(async () => {
  vi.spyOn(os, "homedir").mockReturnValue(home);
  server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (ctx) => ctx.accept());
    client.on("session", (accept) => {
      const session = accept();
      session.on("pty", (ok) => ok?.());
      session.on("shell", (ok) => {
        shell = ok();
        shell.write("Welcome\r\n$ ");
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

it("keeps what a machine says before anyone listens", async () => {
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
  await new Promise((resolve) => setTimeout(resolve, 50));

  let seen = "";
  session.onData((data) => { seen += data; });
  expect(seen).toBe("Welcome\r\n$ ");

  shell.write("ls");
  await vi.waitFor(() => expect(seen).toBe("Welcome\r\n$ ls"));
  session.kill();
});
