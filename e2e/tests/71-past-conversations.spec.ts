import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** Whatever somebody has talked about with an agent can be found again, and gone on with. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const PALETTE = process.platform === "darwin" ? "Meta+p" : "Control+Shift+P";
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const row = (page: Page, text: string | RegExp) => page.getByRole("option").filter({ hasText: text });

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
let shop: string;
test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  agents = new Agents(path.join(profile, "home"));
  shop = path.join(fs.realpathSync.native(agents.home), "shop");
  fs.mkdirSync(shop);
  agents.keeps(shop, [["Fix the total in the cart", "It was off by one."], ["Now round every price to five cents", "Done, in all three places."]]);
  agents.keeps(fs.realpathSync.native(agents.home), [["Why is the login page so slow?", "It loads the whole list."]]);
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});

test("a conversation is found by what was asked in it, and goes on in its folder", async () => {
  await page.keyboard.press(PALETTE);
  await page.getByTestId("command-palette-input").fill("five cents");
  await expect(row(page, "Fix the total in the cart")).toContainText("Now round every price to five cents");
  await look(page, "past-palette");
  await expectTidy(page, "a past conversation in the palette");
  await row(page, "Fix the total in the cart").click();
  await expect(page.locator(".session-row")).toHaveCount(2);
  await expectScreen(terminal(page), 20_000).toContain("Done, in all three places.");
  await expectScreen(terminal(page)).toMatch(/^❯ ?$/m);
  expect(agents.starts.at(-1)).toMatchObject({ name: "claude", args: ["--resume", expect.any(String)], cwd: shop });

  // Now it is open, and choosing it again leads there instead of opening it twice.
  await page.locator(".session-row").first().click();
  await page.getByTestId("tab-create-dropdown").click();
  await page.getByTestId("open-past").click();
  await expect(row(page, "Why is the login page so slow?")).toBeVisible();
  await expect(row(page, "Fix the total in the cart")).toContainText("Open now");
  await look(page, "past-list");
  await expectTidy(page, "the past conversations");
  await row(page, "Fix the total in the cart").click();
  await expectScreen(terminal(page)).toContain("Done, in all three places.");
  await expect(page.locator(".session-row")).toHaveCount(2);
  expect(agents.starts).toHaveLength(1);
});

test("on a phone it goes on in the app, and opens with its words", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expect(phone.locator(".xterm-screen").first()).toBeVisible({ timeout: 15_000 });
    await phone.getByRole("button", { name: "Sessions" }).first().tap();
    await phone.getByTestId("tab-create-dropdown").tap();
    await phone.getByTestId("open-past").tap();
    await expect(row(phone, "Why is the login page so slow?")).toBeVisible();
    await look(phone, "past-phone");
    await expectTidy(phone, "the past conversations on a phone");
    await row(phone, "Why is the login page so slow?").tap();
    await expect(phone.locator(".thread-head h3").locator("visible=true")).toHaveText("Why is the login page so slow?", { timeout: 20_000 });
    await expect(page.locator(".session-row")).toHaveCount(2);
    expect(agents.starts).toHaveLength(1);
  });
});
