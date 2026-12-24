import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import ssh2, { type ServerChannel } from "ssh2";
import { sshKey } from "./sshKeys";

interface Options {
  password?: string;
  /** Its shell keeps sessions that have lost their connection, with Python as on most servers. Otherwise it has none. */
  keeps?: boolean;
  /** What the terminal of a plain connection does. */
  onShell?: (terminal: ServerChannel) => void;
  /** The computer ends the connection when a program is to be started on it, as some routers do. */
  hangsUp?: boolean;
}

const KEEPS = "tron keeps this session";

/**
 * Another computer, reached over SSH through a network that can break. Its commands really run, in a home folder of its
 * own. It lets everybody in, or those who know its password.
 */
export async function startComputer({ password, keeps = false, onShell = () => {}, hangsUp = false }: Options = {}) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron machine's ")));
  if (keeps) fs.writeFileSync(path.join(home, ".bash_profile"), "PS1='\\w \\$ '\n");
  const hostKey = sshKey();
  const lines = new Set<net.Socket>();
  const kept = new Set<string>();
  let isDown = false;
  const server = new ssh2.Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (ctx) =>
      password === undefined || (ctx.method === "password" && ctx.password === password) ? ctx.accept() : ctx.reject(["password"]),
    );
    // A forwarded port ends at whatever answers under that address on this computer.
    client.on("tcpip", (accept, reject, { destIP, destPort }) => {
      const there = net.connect(destPort, destIP === "localhost" ? "127.0.0.1" : destIP);
      let open = false;
      there.once("connect", () => {
        open = true;
        const channel = accept();
        channel.on("error", () => {});
        channel.pipe(there).pipe(channel);
      });
      there.on("error", () => open || reject?.());
    });
    client.on("session", (accept) => {
      const session = accept();
      session.on("pty", (ok) => ok?.());
      session.on("window-change", (ok) => ok?.());
      session.on("shell", (ok) => onShell(ok()));
      session.on("exec", (ok, _no, { command }) => {
        const channel = ok();
        channel.on("error", () => {});
        if (hangsUp) return void client.end();
        const isKeeper = command.endsWith(`"${KEEPS}"`);
        if (isKeeper && !keeps) return void (channel.exit(127), channel.end());
        const env = { PATH: process.env.PATH, HOME: home, SHELL: isKeeper ? "/bin/bash" : "/bin/sh", TMPDIR: home, BASH_SILENCE_DEPRECATION_WARNING: "1" };
        const child = spawn("/bin/sh", ["-c", command], { cwd: home, env });
        if (isKeeper) channel.once("data", (program: Buffer) => kept.add(/"id\\":\\"([\w-]+)/.exec(String(program))![1]));
        child.stdin.on("error", () => {});
        channel.pipe(child.stdin);
        child.stdout.pipe(channel, { end: false });
        child.stderr.pipe(channel.stderr, { end: false });
        channel.on("close", () => child.kill("SIGHUP"));
        child.on("close", (code) => {
          channel.exit(code ?? 1);
          channel.end();
        });
      });
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const network = net.createServer((near) => {
    if (isDown) return void near.destroy();
    const far = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    for (const [one, other] of [[near, far], [far, near]]) {
      lines.add(one);
      one.on("error", () => {}).on("close", () => (lines.delete(one), other.destroy()));
    }
    near.pipe(far).pipe(near);
  });
  await new Promise<void>((ready) => network.listen(0, "127.0.0.1", ready));
  /** What runs there goes on, and nobody hears of it. */
  const breakNetwork = () => {
    isDown = true;
    for (const line of lines) line.destroy();
  };
  const place = `/tmp/tron-${process.getuid?.()}`;
  /** The sessions that go on there without a connection. */
  const leftThere = () => [...kept].filter((id) => fs.existsSync(path.join(place, id)));
  const { port } = network.address() as AddressInfo;
  const key = ssh2.utils.parseKey(hostKey.public);
  if (key instanceof Error) throw key;
  return {
    home,
    port,
    fingerprint: `SHA256:${createHash("sha256").update(key.getPublicSSH()).digest("base64").replace(/=+$/, "")}`,
    breakNetwork,
    mendNetwork: () => void (isDown = false),
    leftThere,
    async stop() {
      breakNetwork();
      await Promise.all([server, network].map((one) => new Promise((done) => one.close(done))));
      // Nobody would come back to them.
      await Promise.all(leftThere().map((id) => new Promise((done) => net.connect(path.join(place, id)).on("error", done).on("close", done).end("k\0\0\0\x04null"))));
    },
  };
}
