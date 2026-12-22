import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { launchTron, quitTron } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { Client } from "../helpers/server";
import { openSettings } from "../helpers/settings";
import { removeFolder } from "../helpers/shell";

const here = path.dirname(fileURLToPath(import.meta.url));

const freePort = () =>
  new Promise<number>((done) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => done(port));
    });
  });

const answers = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = net.connect(port, "127.0.0.1", () => done(!!socket.destroy()));
    socket.on("error", () => done(false));
  });

test("remote access waits until it is turned on, then stays on", async () => {
  const profile = fs.mkdtempSync(path.join(here, "../.test-profile-"));
  const config = () => JSON.parse(fs.readFileSync(path.join(profile, "tron.config.json"), "utf-8"));
  const saved = () => config().webServer;

  let running: ElectronApplication | null = null;
  const quit = async () => {
    const app = running;
    running = null;
    if (app) await quitTron(app);
  };
  const start = async () => {
    await quit();
    running = await launchTron(profile);
    const page = await running.firstWindow();
    await page.waitForSelector(sel.tabBar, { timeout: 15_000 });
    return page;
  };
  const status = (page: Page) =>
    page.evaluate(() => window.electron.ipcRenderer.getWebServerStatus());

  try {
    let page = await start();
    await expect.poll(() => fs.existsSync(path.join(profile, "tron.config.json"))).toBe(true);
    // The last thing a new install saves by itself. Later on this test writes the file.
    await expect.poll(() => config().lastVersion).toBeTruthy();
    expect(saved().enabled).toBe(false);
    expect((await status(page)).running).toBe(false);

    page = await start();
    expect((await status(page)).running).toBe(false);

    await openSettings(page, "remote-access");
    const on = page.getByTestId("toggle-webServer");
    await expect(on).toHaveAttribute("aria-checked", "false");
    const port = await freePort();
    await page.evaluate(
      async (webServer) => {
        const ipc = window.electron.ipcRenderer;
        await ipc.writeConfig({ ...(await ipc.readConfig()), webServer });
      },
      { enabled: false, port, expose: false },
    );
    await page.reload();
    await openSettings(page, "remote-access");
    await on.click();
    await expect(page.getByText("No device can use this computer yet.")).toBeVisible({ timeout: 15_000 });
    expect(await answers(port)).toBe(true);
    expect(saved().signInTold).toBe(true);

    // Only this computer reaches it, so the next device waits for a yes.
    await page.getByTestId("add-device-open").click();
    await expect(page.getByText("Other devices can’t reach this computer yet")).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    // The browser of this computer, which the app opens signed in. Here its address is only caught.
    await running!.evaluate(({ shell }) => {
      const opened: string[] = ((globalThis as { opened?: string[] }).opened = []);
      shell.openExternal = async (url: string) => void opened.push(url);
    });
    await page.getByRole("button", { name: "Open on this computer" }).click();
    const opened = () => running!.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []);
    await expect.poll(opened).toHaveLength(1);
    const [address] = await opened();
    expect(address).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/#[A-Z0-9]{8}$`));

    // An app that is not packaged sends pages to Vite, so this browser is only the socket of one.
    const browser = new Client(`http://127.0.0.1:${port}`);
    try {
      const signedIn = await browser.signIn({ code: address.split("#")[1], page: "main", visit: "one", device: { name: "Chrome on a Mac", kind: "computer" } });
      expect(signedIn.type).toBe("mode");
      await browser.invoke("terminal.create", { cols: 80, rows: 24 });

      const device = page.getByTestId("device");
      await expect(device).toHaveCount(1);
      await expect(device).toContainText("Chrome on a Mac");
      await expect(device).toContainText("Here now");
      // The list shows it, so no notice says it again.
      await expect(page.locator(".notice", { hasText: "Can use this computer now" })).toHaveCount(0);

      // It has a terminal open here, so removing it asks first. Then it is out at once.
      await device.getByRole("button", { name: /^Remove/ }).click();
      await expect(page.getByText("Its terminal on this computer closes, and it needs a new code to come back.")).toBeVisible();
      await page.getByTestId("remove-device").click();
      await expect(browser.wait((m) => m.type === "refused")).resolves.toMatchObject({ why: "removed" });
      expect(await browser.untilClosed()).toBe(true);
      await expect(page.getByText("No device can use this computer yet.")).toBeVisible();
    } finally {
      browser.ws.terminate();
    }

    page = await start();
    await expect.poll(async () => (await status(page)).port, { timeout: 15_000 }).toBe(port);

    // Somebody who had remote access on before 1.13 is told once that devices sign in now.
    await page.evaluate(async (webServer) => {
      const ipc = window.electron.ipcRenderer;
      await ipc.writeConfig({ ...(await ipc.readConfig()), webServer });
    }, { enabled: true, port, expose: false });
    page = await start();
    const notice = page.locator(".notice", { hasText: "Devices sign in with a code now" });
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await notice.locator("button").first().click();
    await expect(notice).toBeHidden();
    await expect(page.getByTestId("toggle-webServer")).toBeVisible();
    await expect.poll(() => saved().signInTold).toBe(true);
  } finally {
    await quit();
    removeFolder(profile);
  }
});
