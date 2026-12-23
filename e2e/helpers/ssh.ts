import { spawn } from "node:child_process";
import fs from "node:fs";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import ssh2 from "ssh2";
import { sshKey } from "../../src/__tests__/fixtures/sshKeys";
import { expect } from "../fixtures/app";
import { sel } from "./selectors";
import { removeFolder } from "./shell";

/**
 * Another computer, reached over SSH: its commands really run, in a home folder of its own. The terminal shows
 * `screen` and only keeps what is `typed`. It lets everybody in, or those who know its password. `leave` ends every
 * connection, and no new one comes about.
 */
export async function startMachine(screen: string, password?: string) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron machine's ")));
  const clients = new Set<ssh2.Connection>();
  let typed = "";
  const server = new ssh2.Server({ hostKeys: [sshKey().private] }, (client) => {
    clients.add(client);
    client.on("error", () => {}).on("close", () => clients.delete(client));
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
      session.on("shell", (ok) => {
        const terminal = ok();
        terminal.on("data", (keys: Buffer) => (typed += keys));
        terminal.write(screen.replace(/\n/g, "\r\n"));
      });
      session.on("exec", (ok, _no, { command }) => {
        const channel = ok();
        const child = spawn("/bin/sh", ["-c", command], { cwd: home, env: { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh", TMPDIR: home } });
        channel.on("error", () => {});
        child.stdin.on("error", () => {});
        channel.pipe(child.stdin);
        child.stdout.pipe(channel, { end: false });
        child.stderr.pipe(channel.stderr, { end: false });
        child.on("close", (code) => {
          channel.exit(code ?? 1);
          channel.end();
        });
      });
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const at = (name: string) => path.join(home, name);
  const leave = () =>
    new Promise<void>((gone) => {
      server.close(() => gone());
      clients.forEach((client) => client.end());
    });
  return {
    home,
    at,
    address: `sam@127.0.0.1:${(server.address() as AddressInfo).port}`,
    write(name: string, text: string) {
      fs.mkdirSync(path.dirname(at(name)), { recursive: true });
      fs.writeFileSync(at(name), text);
    },
    read: (name: string) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8") : null),
    typed: () => typed,
    leave,
    async stop() {
      await leave();
      await removeFolder(home);
    },
  };
}

/** Connects like a person who sees the machine for the first time. */
export async function connectTo(page: Page, address: string) {
  await page.locator(sel.connectMachine).click();
  await page.locator(sel.remoteAddress).fill(address);
  await page.keyboard.press("Enter");
  await page.locator(sel.hostKey).getByRole("button", { name: /It matches/ }).click();
  await expect(page.locator(sel.connectPage)).toBeHidden();
}
