import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { answers } from "../helpers/answers";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** A session without a shell says why, forgets nothing, and leaves all others alone. */

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
/** Windows has no short name for it. */
const HOME = /^~$|[\\/]home$/;
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const state = (page: Page) => page.locator(".workspace-tab[data-active]").getByTestId("pane-state");

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

test.describe("in the app", () => {
  let profile: string;
  let agents: Agents;
  let app: ElectronApplication;
  let page: Page;
  async function open() {
    app = await launchTron(profile, agents.env);
    page = await app.firstWindow();
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 20_000 });
  }

  test.beforeEach(async () => {
    profile = fs.realpathSync.native(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
    agents = new Agents(path.join(profile, "home"));
    fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark" }));
    await open();
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
  });
  test.afterEach(async () => {
    await quitTron(app);
    removeFolder(profile);
  });

  test("a session waits for its folder when that is away, and goes on there with its agent", async () => {
    const drive = path.join(profile, "Outside disk");
    const shop = path.join(drive, "shop");
    fs.mkdirSync(shop, { recursive: true });
    await page.locator(sel.boxText).fill(`cd "${shop}"`);
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await terminal(page).click();
    await page.keyboard.type("claude");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page), 15_000).toMatch(/^❯ ?$/m);
    await page.keyboard.type("Fix the total");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("I looked into this: Fix the total");
    // Tron notes which conversation the agent has.
    await expect.poll(() => fs.readFileSync(path.join(profile, "comebacks.json"), { encoding: "utf8", flag: "a+" }), { timeout: 20_000 }).toContain("--resume");
    await quitTron(app);

    fs.renameSync(drive, `${drive} away`);
    await open();
    await expect(state(page)).toContainText("The folder “shop” is not there. This session goes on when it is back.");
    await expectScreen(terminal(page)).toContain("I looked into this: Fix the total");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await expectTidy(page, "a session whose folder is away");
    await look(page, "away");
    // What is sent now must not run by itself whenever the folder comes back.
    await page.locator(sel.boxText).fill("echo too late");
    await page.keyboard.press("Enter");
    await expect(state(page)).toHaveAttribute("data-tried");
    await expect(page.locator(sel.boxText)).toHaveValue("echo too late");
    // Another start changes nothing.
    await quitTron(app);
    await open();
    await expect(state(page)).toContainText("The folder “shop” is not there.");

    fs.renameSync(`${drive} away`, drive);
    await expect(state(page)).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => agents.starts.at(-1), { timeout: 20_000 }).toMatchObject({ name: "claude", args: ["--resume", expect.any(String)], cwd: shop });
    await expectScreen(terminal(page), 20_000).toMatch(/^❯ ?$/m);
    await expectScreen(terminal(page)).not.toContain("too late");
    await look(page, "away-back");
  });

  test("whoever does not want to wait goes on in the home folder", async () => {
    const shop = path.join(profile, "shop");
    fs.mkdirSync(shop);
    await page.locator(sel.boxText).fill(`cd "${shop}"`);
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await quitTron(app);
    fs.renameSync(shop, `${shop} away`);
    await open();
    await state(page).getByRole("button", { name: "Use the home folder" }).click();
    await expect(state(page)).toHaveCount(0);
    await expect(page.locator(sel.cwdDisplay)).toHaveText(HOME);
    await terminal(page).click();
    await page.keyboard.type("echo still-$((40+2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("still-42");
  });

  test("a phone sees the session that waits as well, and what it showed", async ({ browser }) => {
    const shop = path.join(profile, "shop");
    fs.mkdirSync(shop);
    await page.locator(sel.boxText).fill(`cd "${shop}"; echo before-$((40+2))`);
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("before-42");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await quitTron(app);
    fs.renameSync(shop, `${shop} away`);
    await open();
    await page.getByTestId("tab-create").click();
    await expect(page.locator(".session-row")).toHaveCount(2);
    await expect(page.locator(".session-row").first()).toContainText("No folder");
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      // Behind the list it begins with one that can be used.
      await expect(phone.locator(sel.cwdDisplay).first()).toHaveText(HOME, { timeout: 15_000 });
      const row = phone.locator(".session-row", { hasText: "shop" });
      await expect(row).toContainText("No folder");
      await look(phone, "away-phone-list");
      await row.locator(".session-open").tap();
      await expect(state(phone)).toContainText("The folder “shop” is not there. This session goes on when it is back.");
      await expectScreen(terminal(phone)).toContain("before-42");
      await expectTidy(phone, "a session whose folder is away, on a phone");
      await look(phone, "away-phone");

      fs.renameSync(`${shop} away`, shop);
      await expect(state(phone)).toHaveCount(0, { timeout: 15_000 });
      await phone.locator(sel.boxText).locator("visible=true").fill("echo again-$((40+2))");
      await phone.keyboard.press("Enter");
      await expectScreen(terminal(phone), 15_000).toContain("again-42");
      await expect(phone.locator(sel.cwdDisplay).locator("visible=true")).toContainText("shop");
    });
  });

  test("a saved session waits for its folder too, also when somebody on a phone gives it another one", async ({ browser }) => {
    const shop = path.join(profile, "shop");
    fs.mkdirSync(shop);
    await page.locator(sel.boxText).fill(`cd "${shop}"`);
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await page.locator(".session-row").first().click({ button: "right" });
    await page.locator(sel.tabSaveRemote).click();
    await expect(page.locator(".toast")).toContainText("Saved.");
    fs.renameSync(shop, `${shop} away`);
    await page.locator(sel.tabCreateDropdown).click();
    await page.locator(sel.tabLoadSaved).click();
    await page.locator(sel.savedTabsModal).locator(".saved-row .connect-pick").first().click();
    await expect(state(page)).toContainText("The folder “shop” is not there.");
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await phone.locator(".session-row", { hasText: "No folder" }).locator(".session-open").tap();
      await state(phone).getByRole("button", { name: "Use the home folder" }).tap();
      await expect(state(phone)).toHaveCount(0, { timeout: 15_000 });
      await expect(state(page)).toHaveCount(0);
      await expect(page.locator(sel.cwdDisplay).locator("visible=true")).toHaveText(HOME);
    });
  });

  test("a shell that does not start says why, and has another try", async () => {
    await answers(app, "terminal.create", "fail");
    await page.getByTestId("tab-create").click();
    await expect(page.locator(".session-row")).toHaveCount(2, { timeout: 15_000 });
    await expect(state(page)).toContainText("The shell did not start. The disk does not answer.");
    await expectTidy(page, "a shell that did not start");
    await look(page, "no-shell");
    await answers(app, "terminal.create", "work");
    await state(page).getByRole("button", { name: "Try again" }).click();
    await expect(state(page)).toHaveCount(0);
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    await terminal(page).click();
    await page.keyboard.type("echo here-$((40+2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("here-42");
  });

  test("a new session is there although its shell takes long", async () => {
    await answers(app, "terminal.create", "never come");
    await page.getByTestId("tab-create").click();
    await expect(page.locator(".session-row")).toHaveCount(2);
    await expect(state(page)).toContainText("The shell takes long to start.");
    await expectTidy(page, "a shell that takes long");
  });

  test("one shell that takes long holds up nothing but itself", async () => {
    await page.getByTestId("tab-create").click();
    await expect(page.locator(".session-row")).toHaveCount(2);
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    const first = (await page.locator(".session-row .session-open").first().getAttribute("data-testid"))!;
    const slow = await page.evaluate(() => Object.keys(Object.fromEntries((window as unknown as { __layoutSessions: Map<string, unknown> }).__layoutSessions)).at(-1)!);
    await answers(app, "terminal.create", "never come", { reconnectId: slow });
    await page.reload();
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
    await expect(state(page)).toContainText("The shell takes long to start.");
    await page.getByTestId(first).click();
    await expect(state(page)).toHaveCount(0);
    await terminal(page).click();
    await page.keyboard.type("echo other-$((40+2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("other-42");
  });
});

test("a server of its own keeps the folder as well", async ({ browser }) => {
  const server = await TestServer.start();
  const shop = path.join(server.home, "shop");
  try {
    fs.mkdirSync(shop);
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    await page.locator(sel.boxText).fill(`cd "${shop}"`);
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    // On Windows it ends at once, and only what is on the disk by then is left.
    await page.waitForTimeout(2_500);
    await server.stop();
    fs.renameSync(shop, `${shop} away`);
    await server.start();
    await page.reload();
    await expect(state(page)).toContainText("The folder “shop” is not there.", { timeout: 20_000 });
    await expectScreen(terminal(page)).toContain("cd ");
    fs.renameSync(`${shop} away`, shop);
    await expect(state(page)).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await terminal(page).click();
    await page.keyboard.type("pwd; echo there-$((40+2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toMatch(/shop\s[^]*there-42/);
  } finally {
    await server.end();
  }
});
