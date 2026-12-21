import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { launchTron, quitTron } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";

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
  const saved = () => JSON.parse(fs.readFileSync(path.join(profile, "tron.config.json"), "utf-8")).webServer;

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
    await expect(page.getByTestId("web-server-addresses")).toContainText(`http://localhost:${port}`, { timeout: 15_000 });
    expect(await answers(port)).toBe(true);

    page = await start();
    await expect.poll(async () => (await status(page)).port, { timeout: 15_000 }).toBe(port);
  } finally {
    await quit();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
