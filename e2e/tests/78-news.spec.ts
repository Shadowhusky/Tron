import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents, type Turn } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { keyOf } from "../helpers/keys";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** What has ended while nobody looked has a mark in the list, until somebody has seen it at the computer or on a device. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });
test.describe.configure({ timeout: 120_000 });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const row = (page: Page, name: string) => page.locator(".session-row", { hasText: name });
const mark = (page: Page, name: string) => row(page, name).getByRole("img", { name: "New" });
const inFront = (page: Page) => page.locator(".session-row[data-here] .session-name");

const TURNS: Record<string, Turn[]> = {
  "Run all the tests": [{ uses: ["Bash", { command: "npm test" }], got: "214 passed", takes: 7_000 }, { ends: "All 214 tests pass." }],
  "Write the notes": [{ uses: ["Bash", { command: "git log --oneline" }], got: "", asks: true }, { ends: "Here they are." }],
};

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
async function open() {
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
}
test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  agents = new Agents(path.join(profile, "home"));
  agents.turns(TURNS);
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  await open();
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});

async function run(line: string) {
  await terminal(page).click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}
async function start(words: string) {
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
  await run("claude");
  await expectScreen(terminal(page), 15_000).toMatch(/^❯ ?$/m);
  await run(words);
}
async function another() {
  const before = await page.locator(".session-row").count();
  await page.locator(sel.tabCreate).first().click();
  await expect(page.locator(".session-row")).toHaveCount(before + 1);
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
}

test("what has ended meanwhile is marked until somebody has seen it, here or on a phone", async ({ browser }) => {
  await start("Run all the tests");
  await another();
  await expect(mark(page, "Run all the tests")).toBeVisible({ timeout: 25_000 });
  await expectTidy(page, "a mark for what has ended meanwhile");
  await look(page, "news");
  await expect(page.locator(".notice")).toHaveCount(0, { timeout: 15_000 });
  await expect(mark(page, "Run all the tests")).toBeVisible();

  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    // The first time the list opens by itself.
    await expect(mark(phone, "Run all the tests")).toBeVisible({ timeout: 15_000 });
    await look(phone, "news-phone");
    await row(phone, "Run all the tests").locator(".session-open").tap();
    await expect(mark(page, "Run all the tests")).toHaveCount(0);
  });
});

test("it outlives a restart, and one key leads to who waits, and then to what is new", async () => {
  await start("Run all the tests");
  await another();
  await start("Write the notes");
  await expectScreen(terminal(page)).toContain("Do you want to proceed?");
  await another();
  await expect(mark(page, "Run all the tests")).toBeVisible({ timeout: 25_000 });
  await terminal(page).click();
  await page.keyboard.press(keyOf("nextCalling"));
  await expect(inFront(page)).toHaveText("Write the notes");
  await page.keyboard.press(keyOf("nextCalling"));
  await expect(inFront(page)).toHaveText("Run all the tests");
  await expect(mark(page, "Run all the tests")).toHaveCount(0);

  await run("Run all the tests");
  await page.locator(".session-row").last().locator(".session-open").click();
  await expect(mark(page, "Run all the tests")).toBeVisible({ timeout: 25_000 });
  await quitTron(app);
  await open();
  await expect(mark(page, "Run all the tests")).toBeVisible({ timeout: 15_000 });
  await row(page, "Run all the tests").locator(".session-open").click();
  await expect(mark(page, "Run all the tests")).toHaveCount(0);
});
