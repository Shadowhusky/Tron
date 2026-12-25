import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { ipcOf, signedInBrowser } from "../helpers/appServer";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { freePort } from "../helpers/server";
import { openSettings } from "../helpers/settings";
import { onWindows, removeFolder } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";

/** A shell on a server does not end with its connection. */

test.skip(onWindows, "The other computer runs on this one, and its shell needs a Unix.");
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

let profile: string;
let app: ElectronApplication;
let page: Page;
let machine: Awaited<ReturnType<typeof startMachine>>;

async function open() {
  app = await launchTron(profile);
  page = await app.firstWindow();
  page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
}
test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal",
  }));
  machine = await startMachine("$ ", undefined, true);
  await open();
  await connectTo(page, machine.address);
  await expectScreen(screen(), 15_000).toMatch(/ \$ $/m);
});
test.afterEach(async () => {
  await quitTron(app);
  await machine.stop();
  removeFolder(profile);
});

const screen = () => page.locator(".xterm-screen:visible").first();
const banner = () => page.getByTestId("disconnected-banner");
async function run(line: string) {
  await screen().click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}
const ticks = async () => (await screenText(screen())).match(/^tick-\d+/gm) ?? [];

test("after a break in the network everything is there, and nothing twice", async () => {
  await run("mkdir -p deep/er; cd deep/er; for i in 1 2 3 4 5 6 7 8 9; do echo tick-$i; sleep 0.5; done");
  await expect.poll(ticks).toContain("tick-2");
  machine.breakNetwork();
  await expect(banner()).toContainText("Offline. What runs there goes on.", { timeout: 15_000 });
  if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/ssh-offline.png` });
  await page.waitForTimeout(3000);
  machine.mendNetwork();
  // Whoever types while it comes back gets nothing of that line there, and not only its second half.
  await screen().click();
  while (await banner().isVisible()) await page.keyboard.type("X", { delay: 40 });
  await page.keyboard.type("XXXXXXXXXXXX", { delay: 40 });
  await page.waitForTimeout(1000);
  await expect.poll(ticks, { timeout: 15_000 }).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `tick-${n}`));
  expect(await screenText(screen())).not.toContain("X");
  await run('echo again-$((40+2)) in "${PWD##*/}"');
  await expectScreen(screen()).toContain("again-42 in er");
  expect((await screenText(screen())).match(/mkdir -p deep/g)).toHaveLength(1);
});

test("a restart of Tron leads back to the same shell, and closing it ends it", async () => {
  await run("cd /tmp; name=kestrel; for i in 1 2 3 4 5 6 7 8 9; do echo tick-$i; sleep 0.5; done");
  await expect.poll(ticks).toContain("tick-2");
  await quitTron(app);
  expect(machine.leftThere()).toHaveLength(1);
  await open();
  await expect.poll(ticks, { timeout: 30_000 }).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `tick-${n}`));
  await run("echo $name-$((40+2)); pwd");
  await expectScreen(screen()).toMatch(/^kestrel-42\s+\/tmp/m);
  if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/ssh-back.png` });

  const row = page.locator(".session").last();
  await row.hover();
  await row.locator('[data-testid^="tab-close-"]').click();
  // Tron asks the server first whether something runs there, and then whoever closes it.
  const sure = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true });
  await expect(async () => {
    if (await sure.isVisible()) await sure.click();
    await expect(page.locator(".machine")).toHaveCount(1, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await expect.poll(machine.leftThere, { timeout: 30_000 }).toEqual([]);
});

test("a phone that shows it is back in the same shell too, after a restart of Tron", async ({ browser }) => {
  await quitTron(app);
  const port = await freePort();
  const settings = path.join(profile, "tron.config.json");
  fs.writeFileSync(settings, JSON.stringify({ ...JSON.parse(fs.readFileSync(settings, "utf8")), webServer: { enabled: true, port, expose: false } }));
  await open();
  // Nobody can type there until it is connected again.
  await expect(async () => {
    await run("name=kestrel; echo ready-$((40+2))");
    await expectScreen(screen(), 2000).toContain("ready-42");
  }).toPass({ timeout: 30_000 });
  const phone = await signedInBrowser(browser, `http://127.0.0.1:${port}`, ipcOf(page), { viewport: { width: 1000, height: 620 } });
  const theirs = phone.locator(".machine").filter({ hasText: "sam@127.0.0.1" });
  await theirs.locator(".session-open").click({ timeout: 15_000 });
  const there = phone.locator(".workspace-tab[data-active] .xterm-screen:visible");
  await expectScreen(there).toContain("ready-42");
  await quitTron(app);
  await phone.waitForTimeout(1000);
  await open();
  await expect(phone.locator(".offline-bar")).toHaveCount(0, { timeout: 40_000 });
  await there.click();
  await phone.keyboard.type("echo $name-from-the-phone");
  await phone.keyboard.press("Enter");
  await expectScreen(there).toContain("kestrel-from-the-phone");
  await expectScreen(screen()).toContain("kestrel-from-the-phone");
});

test("it says as much of its commands as a shell of this computer", async () => {
  await run("mkdir -p deep/er; cd deep/er");
  const shown = (what: string) => page.locator(".workspace-tab[data-active]").locator(what);
  await expect(shown(".pane-path")).toContainText("deep/er");
  await run("gti --version");
  await expectScreen(screen()).toMatch(/not found/);
  const field = shown(sel.boxText);
  await expect(shown(".composer-hint")).toContainText("git --version");
  await field.click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expectScreen(screen()).toContain("git version");
  // The commands of Tron's agent stand there like anybody's, without a mark of its own behind them.
  const id = (await page.locator("[data-pane-session]").locator("visible=true").first().getAttribute("data-pane-session"))!;
  const answer = await page.evaluate((id) => window.electron.ipcRenderer.invoke("terminal.execInTerminal", { sessionId: id, command: "echo from-$((40+2)); (exit 4)" }), id);
  expect(answer).toMatchObject({ stdout: "from-42", exitCode: 4 });
  expect(await screenText(screen())).toMatch(/\$ echo from-\$\(\(40\+2\)\); \(exit 4\)\s+from-42/);
  if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/ssh-commands.png` });
});

test("whoever does not want that has shells that end with their connection", async () => {
  await openSettings(page, "machines");
  const toggle = page.getByTestId("toggle-keepRemoteShells");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/ssh-setting.png` });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.locator(sel.settingsBack).click();
  expect(machine.leftThere()).toHaveLength(1);
  await page.waitForTimeout(500);
  machine.breakNetwork();
  await expect(banner()).toContainText("Offline.", { timeout: 15_000 });
  machine.mendNetwork();
  await expect(banner()).toBeHidden({ timeout: 40_000 });
  // The one from before was kept, and the plain shell of this computer only shows a prompt.
  await expectScreen(screen()).toMatch(/\$ $/m);
});
