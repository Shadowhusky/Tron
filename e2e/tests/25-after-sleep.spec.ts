import { generateKeyPairSync } from "node:crypto";
import net, { type AddressInfo } from "node:net";
import type { ElectronApplication } from "@playwright/test";
import ssh2 from "ssh2";
import { test, expect } from "../fixtures/app";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { Client, freePort, TestServer } from "../helpers/server";

/**
 * Stands between the app and a computer. After `quiet()` the connections it has pass nothing on and
 * stay open, like a network that went away while the computer slept. New ones still get through, slowly.
 */
async function between(port: number) {
  const open = new Set<net.Socket>();
  const quiet = new Set<net.Socket>();
  let hold = 0;
  const proxy = net.createServer((near) => {
    open.add(near);
    near.pause();
    near.on("error", () => {});
    setTimeout(() => {
      const far = net.connect(port, "127.0.0.1", () => near.resume());
      far.on("error", () => {});
      near.on("data", (data) => quiet.has(near) || far.write(data));
      far.on("data", (data) => quiet.has(near) || near.write(data));
      const end = () => {
        open.delete(near);
        near.destroy();
        far.destroy();
      };
      near.on("close", end);
      far.on("close", end);
    }, hold);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  return {
    port: (proxy.address() as AddressInfo).port,
    quiet() {
      for (const socket of open) quiet.add(socket);
      hold = 1500;
    },
    close() {
      for (const socket of open) socket.destroy();
      proxy.close();
    },
  };
}

const wakeUp = (app: ElectronApplication) => app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));

test("after waking up, a terminal on another Tron that stopped answering reconnects at once", async ({ electronApp, page }) => {
  const tron = await TestServer.start();
  const line = await between(tron.port);
  try {
    const connect = page.locator(sel.connectPage);
    await page.locator(sel.connectMachine).click();
    await page.locator(sel.remoteAddress).fill(`http://127.0.0.1:${line.port}`);
    await page.locator(sel.remoteAddress).press("Enter");
    await connect.getByLabel("Code", { exact: true }).pressSequentially((await tron.pair()).code);
    await expect(connect).toBeHidden();
    const shell = page.locator(".xterm-screen:visible").last();
    await expectScreen(shell).toMatch(/\S/);

    line.quiet();
    await wakeUp(electronApp);
    // Its heartbeat would take 30 seconds or more to notice.
    const lost = page.getByText("Reconnecting. Your text is kept.");
    await expect(lost).toBeVisible({ timeout: 7000 });
    await expect(lost).toBeHidden({ timeout: 15_000 });
    await shell.click();
    await page.keyboard.type("echo BACK_$((6*7))");
    await page.keyboard.press("Enter");
    await expectScreen(shell).toContain("BACK_42");
  } finally {
    line.close();
    await tron.end();
  }
});

/** A host that takes the password "fixture" from "tester", and counts the shells it opens. */
async function sshHost() {
  const hostKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs1" });
  let shells = 0;
  const host = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on("error", () => {});
    client
      .on("authentication", (ctx) =>
        ctx.method === "password" && ctx.username === "tester" && ctx.password === "fixture" ? ctx.accept() : ctx.reject(["password"]),
      )
      .on("ready", () =>
        client.on("session", (accept) => {
          const session = accept();
          session.on("pty", (ok) => ok());
          // Tron asks a host like this whether it is still there.
          session.on("exec", (ok, _reject, { command }) => {
            const stream = ok();
            stream.write(command.startsWith("printf ") ? command.slice(7) : "/home/tester\n");
            stream.exit(0);
            stream.end();
          });
          session.on("shell", (ok) => {
            shells++;
            const stream = ok();
            stream.on("error", () => {});
            // An agent runs in the first one, and ends with the connection.
            stream.write(`TRON_TEST_SHELL_${shells}\r\n${shells === 1 ? "\x1b]7501;state=working\x07" : ""}$ `);
          });
        }),
      );
  });
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  return { port: (host.address() as AddressInfo).port, shells: () => shells, close: () => host.close() };
}

test("after waking up, an SSH terminal whose host stopped answering says so and reconnects in place", async ({ electronApp, page }) => {
  const host = await sshHost();
  const line = await between(host.port);
  try {
    const connect = page.locator(sel.connectPage);
    await page.evaluate(() => window.dispatchEvent(new Event("tron:open-ssh-modal")));
    await page.locator(sel.remoteAddress).fill(`tester@127.0.0.1:${line.port}`);
    await connect.getByRole("button", { name: /^Options for/ }).first().click();
    await connect.getByLabel("Password", { exact: true }).fill("fixture");
    await connect.getByText("Save the password").click();
    await connect.getByRole("button", { name: "Test", exact: true }).click();
    await expect(page.locator(sel.hostKey)).toContainText("SHA256:");
    await connect.getByRole("button", { name: "It matches, test" }).click();
    await expect(connect.locator(".connect-end")).toContainText("Signed in as tester");
    await connect.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(connect).toBeHidden();
    const shell = page.locator(".xterm-screen:visible").last();
    await expectScreen(shell).toContain("TRON_TEST_SHELL_1");
    const working = page.locator(".session-row .spinner");
    await expect(working).toBeVisible();

    line.quiet();
    await wakeUp(electronApp);
    // ssh2's own keepalive would take up to a minute.
    const banner = page.getByTestId("disconnected-banner");
    await expect(banner).toContainText("Reconnecting to ", { timeout: 9000 });
    await expect(banner).toBeHidden({ timeout: 15_000 });
    // The same pane, with what it showed before, and a new shell.
    await expectScreen(shell).toContain("TRON_TEST_SHELL_2");
    await expectScreen(shell).toContain("TRON_TEST_SHELL_1");
    expect(host.shells()).toBe(2);
    await expect(working).toHaveCount(0);
  } finally {
    line.close();
    host.close();
  }
});

test("after waking up, the app tells the server it started, which checks its own SSH connections", async ({ electronApp, page }) => {
  const host = await sshHost();
  const line = await between(host.port);
  const port = await freePort();
  const ipc = <T>(channel: string, ...data: unknown[]) =>
    page.evaluate(([channel, data]) => window.electron.ipcRenderer.invoke(channel as string, ...(data as unknown[])), [channel, data] as const) as Promise<T>;
  let browser: Client | undefined;
  try {
    expect((await ipc<{ success: boolean }>("webServer.start", port, false)).success).toBe(true);
    const { code } = await ipc<{ code: string }>("devices.code");
    browser = new Client(`http://127.0.0.1:${port}`);
    expect((await browser.signIn({ code, page: "main", visit: "one", device: { name: "iPhone", kind: "phone" } })).type).toBe("mode");
    const target = { host: "127.0.0.1", port: line.port };
    const fingerprint = await browser.invoke("ssh.inspectHost", target);
    const { sessionId } = await browser.invoke("ssh.connect", {
      ...target, id: "after-sleep", username: "tester", authMethod: "password", password: "fixture", fingerprint, cols: 80, rows: 24,
    });

    line.quiet();
    await wakeUp(electronApp);
    const ended = await browser.wait((m) => m.channel === "ssh.statusChange" && m.data.sessionId === sessionId && m.data.status !== "connected", 9000);
    expect(ended.data).toMatchObject({ status: "disconnected", lost: true });
  } finally {
    browser?.close();
    await ipc("webServer.stop").catch(() => {});
    line.close();
    host.close();
  }
});
