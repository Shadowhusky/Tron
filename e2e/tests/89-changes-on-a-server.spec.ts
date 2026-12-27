import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows, removeFolder } from "../helpers/shell";
import { makeShop, REQUEST, THEIRS } from "../helpers/shop";
import { connectTo, startMachine } from "../helpers/ssh";
import { expectTidy } from "../helpers/tidy";

/** What an agent on a server has changed there is read here, line by line, and comments go back to it. */

test.skip(onWindows, "the server is this computer, and it needs a shell and Python like one");
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const LONG = Array.from({ length: 60 }, (_, i) => `export const price${i} = ${i};`);

let profile: string;
let machine: Awaited<ReturnType<typeof startMachine>>;
let agents: Agents;
let shop: string;
let app: ElectronApplication;
let page: Page;
const pane = (on = page) => on.locator(sel.activeTab);
const screen = () => pane().locator(".xterm-screen:visible").first();
const count = (on = page) => pane(on).getByTestId("change-count");
const sheet = (on = page) => pane(on).getByTestId("changes");
const files = (on = page) => sheet(on).locator(".change-file .step-label");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...args], { cwd: shop, encoding: "utf8" });

async function type(line: string) {
  await screen().click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

test.beforeEach(async () => {
  profile = fs.realpathSync(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
  machine = await startMachine("$ ", undefined, true);
  agents = new Agents(machine.home);
  fs.appendFileSync(path.join(machine.home, ".bash_profile"), "PS1='\\w \\$ '\n");
  shop = makeShop(agents);
  agents.writes({ claude: { "src/cart.ts": THEIRS, "src/prices.ts": `${LONG.with(30, "export const price30 = 31;").join("\n")}\n` } });
  fs.writeFileSync(path.join(shop, "src/prices.ts"), `${LONG.join("\n")}\n`);
  git("add", "src/prices.ts");
  git("commit", "-qm", "Prices");
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  app = await launchTron(profile);
  page = await app.firstWindow();
  page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await connectTo(page, machine.address);
  await expectScreen(screen(), 15_000).toMatch(/ \$ $/m);
  await type("cd Projects/shop && claude");
  await expectScreen(screen(), 15_000).toMatch(/^❯ ?$/m);
});
test.afterEach(async () => {
  await quitTron(app);
  await machine.stop();
  removeFolder(profile);
});

test("its changes are read line by line, and a comment goes back to it", async () => {
  await expect(count()).toHaveText("+2 −1", { timeout: 15_000 });
  await expect(pane().locator(".pane-detail")).toContainText("shopmain");
  const before = git("status", "--porcelain=v2", "--branch");
  const index = fs.statSync(path.join(shop, ".git/index")).mtimeMs;
  await type(REQUEST);
  await expect(count()).toHaveText("+5 −4", { timeout: 30_000 });
  // The stand-in hears nothing while it works.
  await expectScreen(screen(), 30_000).toContain("All 214 tests pass.");
  await count().click();
  await expect(files()).toHaveText(["src/cart.ts", "src/invoice.ts", "src/notes.md", "src/prices.ts"]);
  await expect(sheet().locator(".change-line", { hasText: "price30 = 31" })).toBeVisible();
  await expectTidy(page, "changes on a server");
  await look(page, "server-changes");

  await sheet().locator(".change-gap").first().click();
  await expect(sheet().locator(".change-line", { hasText: "price0 = 0;" })).toHaveCount(1);
  await sheet().locator(".change-line", { hasText: "const subtotal = sum" }).click();
  await pane().locator(sel.boxText).fill("Name it net.");
  await pane().locator(sel.boxText).press("Enter");
  await expect(sheet().locator(".change-note")).toHaveText("Name it net.");
  await pane().locator(sel.key).click();
  await expect.poll(() => agents.asked().at(-1), { timeout: 20_000 }).toMatch(/^Address these comments on the changes:[^]*src\/cart\.ts[^]*Name it net\./);

  // Nothing of the project was touched by looking at it.
  expect(before).toContain("src/invoice.ts");
  expect(fs.statSync(path.join(shop, ".git/index")).mtimeMs).toBe(index);
});

test("without a connection they stay as they were, and then what is new comes in", async () => {
  await count().click({ timeout: 15_000 });
  await expect(files()).toHaveText(["src/invoice.ts", "src/notes.md"]);
  machine.breakNetwork();
  await expect(page.getByTestId("disconnected-banner")).toBeVisible({ timeout: 20_000 });
  machine.write("Projects/shop/src/tax.ts", "export const tax = 0.2;\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(1_500);
  await expect(files()).toHaveText(["src/invoice.ts", "src/notes.md"]);
  await expect(count()).toHaveText("+2 −1");
  machine.mendNetwork();
  await expect(files()).toHaveText(["src/invoice.ts", "src/notes.md", "src/tax.ts"], { timeout: 40_000 });
  await expect(count()).toHaveText("+3 −1");
});

test("on a phone they are read as well", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await phone.locator(".session-row", { hasText: "shop" }).tap();
    await expect(count(phone)).toHaveText("+2 −1", { timeout: 20_000 });
    await count(phone).tap();
    await expect(files(phone)).toHaveText(["src/invoice.ts", "src/notes.md"]);
    await expect(sheet(phone).locator(".change-line", { hasText: "invoice = 2" })).toBeVisible();
    await expectTidy(phone, "changes on a server, on a phone");
    await look(phone, "server-changes-phone");
    await phone.context().close();
  });
});
