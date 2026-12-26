import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** An agent that has reached the limit of its plan goes on by itself when that is over, once somebody has said so. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });
// A limit is waited for as it is, and that alone takes most of a minute.
test.describe.configure({ timeout: 120_000 });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
/** At the computer a card says so for all agents together, and on a phone the box of the session in front. */
const card = (page: Page) => page.locator(".notice[data-kind=limit]");
const note = (page: Page) => page.getByTestId("box-note").locator("visible=true");
const TIME = String.raw`(tomorrow at )?\d\d:\d\d( [AP]M)?`;
/** The short form beside the name of a session. */
const UNTIL = /until ([A-Z][a-z]{2} )?\d\d:\d\d( [AP]M)?$/;
const row = (page: Page, n = 0) => page.locator(".session-row").nth(n);

async function run(page: Page, line: string) {
  await terminal(page).click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}
/** Asks for something that takes more than the plan allows. The limit is over at this moment. */
async function reach(page: Page, agents: Agents, until: number, more: { hasMenu?: boolean; isItself?: boolean } = {}) {
  agents.turns({
    "Build it": [{ says: "I begin with the cart." }, { limit: { kind: "five_hour", until, ...more } }, ...(more.isItself ? [{ ends: "It is built." }] : [])],
    continue: [{ ends: "It is built." }],
  });
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
  await run(page, "claude");
  await expectScreen(terminal(page), 15_000).toMatch(/^❯ ?$/m);
  await run(page, "Build it");
  await expectScreen(terminal(page)).toContain("hit your 5-hour limit");
}
/** Whole seconds, as the service tells it. */
const soon = (seconds: number) => Math.ceil(Date.now() / 1000 + seconds) * 1000;

test.describe("in the app", () => {
  let profile: string;
  let agents: Agents;
  let app: ElectronApplication;
  let page: Page;
  test.beforeEach(async () => {
    profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
    agents = new Agents(path.join(profile, "home"));
    fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark" }));
    await open();
  });
  test.afterEach(async () => {
    await quitTron(app);
    removeFolder(profile);
  });
  async function open() {
    app = await launchTron(profile, agents.env);
    page = await app.firstWindow();
    page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  }

  test("one press, and all of them go on when the limit is over, also past the menu that is in the way", async () => {
    const until = soon(45);
    await reach(page, agents, until, { hasMenu: true });
    await expect(card(page)).toHaveText(new RegExp(`^5-hour limit reachedClaude Code has stopped until ${TIME}\\.Go on then$`), { timeout: 20_000 });
    await page.getByTestId("tab-create").click();
    await expect(row(page, 1)).toHaveAttribute("data-here");
    await reach(page, agents, until);
    await expect(card(page)).toHaveText(new RegExp(`^5-hour limit reached2 agents have stopped until ${TIME}\\.Go on then$`), { timeout: 20_000 });
    await expect(card(page)).toHaveCount(1);
    await expectTidy(page, "a limit that was reached");
    await look(page, "limit");
    await card(page).getByRole("button", { name: "Go on then" }).click();
    await expect(card(page)).toHaveCount(0);
    for (const n of [0, 1]) await expect(row(page, n)).toContainText(UNTIL);
    await expectTidy(page, "agents that go on later");
    await look(page, "limit-waits");
    expect(agents.asked()).toEqual(["Build it", "Build it"]);
    await expect.poll(() => agents.asked(), { timeout: 90_000 }).toEqual(["Build it", "Build it", "continue", "continue"]);
    await expectScreen(terminal(page)).toMatch(/continue[^]*It is built\./);
    for (const n of [0, 1]) await expect(row(page, n)).not.toContainText(UNTIL);
    await expect(card(page)).toHaveCount(0);
  });

  test("one that goes on by itself is left alone, and Tron says when that is", async ({ browser }) => {
    await servingFromApp(page, async (url, ipc) => {
      await reach(page, agents, soon(45), { isItself: true });
      await expect(row(page)).toContainText(UNTIL, { timeout: 20_000 });
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expect(note(phone)).toHaveText(new RegExp(`^Claude Code will go on (at )?${TIME}\\.Don’t$`), { timeout: 20_000 });
      await expect(card(page)).toHaveCount(0);
      await expectScreen(terminal(page), 90_000).toContain("It is built.");
      expect(agents.asked()).toEqual(["Build it"]);
      await expect(row(page)).not.toContainText(UNTIL, { timeout: 30_000 });

      // Called off here it stops there, and then it can be wanted again.
      await reach(page, agents, soon(3_600), { isItself: true });
      await note(phone).getByRole("button", { name: "Don’t" }).tap({ timeout: 20_000 });
      await expectScreen(terminal(page)).toContain("Automatic continue cancelled");
      await expect(card(page)).toContainText("Go on then", { timeout: 30_000 });
      await expect(note(phone)).toContainText("Go on then");
    });
  });

  test("it waits while Tron starts again, and does not go on after a no or when somebody goes on themselves", async () => {
    await reach(page, agents, soon(50));
    await card(page).getByRole("button", { name: "Go on then" }).click({ timeout: 20_000 });
    await expect(row(page)).toContainText(UNTIL);
    await row(page).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Don’t go on/ }).click();
    await expect(row(page)).not.toContainText(UNTIL);
    await card(page).getByRole("button", { name: "Go on then" }).click();
    await expect(row(page)).toContainText(UNTIL);

    await quitTron(app);
    await open();
    await expect(row(page)).toContainText(UNTIL, { timeout: 15_000 });
    await expect.poll(() => agents.starts.length, { timeout: 20_000 }).toBe(2);
    await expectScreen(terminal(page), 20_000).toMatch(/^❯ ?$/m);
    await run(page, "And the checkout?");
    await expectScreen(terminal(page)).toContain("I looked into this: And the checkout?");
    await expect(row(page)).not.toContainText(UNTIL, { timeout: 40_000 });
    await page.waitForTimeout(45_000);
    expect(agents.asked()).toEqual(["Build it", "And the checkout?"]);
  });

  test("a phone can say so as well, and the computer shows it", async ({ browser }) => {
    await servingFromApp(page, async (url, ipc) => {
      await reach(page, agents, soon(40));
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expect(note(phone)).toHaveText(new RegExp(`^5-hour limit reached\\. Claude Code has stopped until ${TIME}\\.Go on then$`), { timeout: 30_000 });
      await expectTidy(phone, "a limit that was reached, on a phone");
      await look(phone, "limit-phone");
      await note(phone).getByRole("button", { name: "Go on then" }).tap();
      await expect(note(phone)).toHaveText(new RegExp(`^Claude Code will go on (at )?${TIME}\\.Don’t$`));
      await expect(card(page)).toHaveCount(0);
      await expect(row(page)).toContainText(UNTIL);
      await expectScreen(terminal(page), 90_000).toContain("It is built.");
      await expect(note(phone)).toHaveCount(0);
    });
  });
});

test("on a server it goes on while no page is open", async ({ browser }) => {
  const server = await TestServer.start();
  const agents = new Agents(server.home);
  await server.stop();
  await server.start(agents.env);
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
    await reach(page, agents, soon(30));
    await card(page).getByRole("button", { name: "Go on then" }).click({ timeout: 20_000 });
    await expect(row(page)).toContainText(UNTIL);
    await context.close();
    await expect.poll(() => agents.asked(), { timeout: 90_000 }).toEqual(["Build it", "continue"]);
  } finally {
    await server.end();
  }
});
