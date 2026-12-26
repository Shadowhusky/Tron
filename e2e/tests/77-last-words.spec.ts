import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { startPushService } from "../../src/__tests__/fixtures/pushService";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents, type Turn } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** The list on a phone, a notice in the app and a call say what an agent has said last. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();

const TURNS: Record<string, Turn[]> = {
  "Fix the total in the cart": [{ ends: "The **discount** was taken twice. It is in `src/cart.ts`." }],
  "Write the release notes": [
    { says: "I look at what has changed." },
    { uses: ["Bash", { command: "git log --oneline" }], got: "", asks: true },
    { ends: "Here they are:\n\n- Faster search" },
  ],
  "Run all the tests": [{ uses: ["Bash", { command: "npm test" }], got: "214 passed", takes: 11_000 }, { ends: "All **214 tests** pass. Shall I commit it?" }],
};

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  agents = new Agents(path.join(profile, "home"));
  agents.turns(TURNS);
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  app = await launchTron(profile, { ...agents.env, TRON_TEST_AWAY: "1" });
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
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
async function ask(words: string) {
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

test("the list on a phone tells sessions apart by what was said last in each", async ({ browser }) => {
  await ask("Fix the total in the cart");
  await another();
  await ask("Write the release notes");
  await expectScreen(terminal(page)).toContain("Do you want to proceed?");
  await another();
  await run("echo hello");
  await expectScreen(terminal(page)).toMatch(/^hello$/m);

  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expectScreen(terminal(phone), 15_000).toMatch(/^hello$/m);
    await phone.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    const row = (name: string) => phone.locator(".session-row", { hasText: name });
    const line = (name: string) => row(name).locator("small");
    await expect(line("Fix the total")).toHaveText("The discount was taken twice. It is in src/cart.ts.");
    await expect(line("Write the release notes")).toHaveText("git log --oneline");
    await expect(row("Write the release notes")).toContainText("Needs you");
    await expect(phone.locator(".session-row[data-here] small")).toHaveText("echo hello");
    await expectTidy(phone, "what was said last, in the list of a phone");
    await look(phone, "last-words-phone");

    await page.locator(".session-row", { hasText: "Write the release notes" }).locator(".session-open").click();
    await terminal(page).click();
    await page.keyboard.press("Enter");
    await expect(line("Write the release notes")).toHaveText("Here they are: Faster search");
    await run("And one for the shop");
    await expect(line("Write the release notes")).toHaveText(/^I looked into this: And one for the shop/);
  });
});

test("a notice in the app and a call to a phone bring the last words", async ({ browser }) => {
  const service = await startPushService();
  try {
    await ask("Run all the tests");
    await another();
    await servingFromApp(page, async (url, ipc) => {
      const phone = service.browser("phone");
      const there = await signedInBrowser(browser, url, ipc, PHONE);
      await there.evaluate(([about]) => window.electron.ipcRenderer.invoke("calls.want", about), [{ ...phone.subscription, origin: url }]);
      await there.close();
      const notice = page.locator(".notice", { hasText: "Run all the tests" });
      await expect(notice.locator("small")).toHaveText("All 214 tests pass. Shall I commit it?", { timeout: 25_000 });
      await look(page, "last-words-notice");
      await expect.poll(phone.heard, { timeout: 25_000 }).toMatchObject([{ title: "Run all the tests", body: expect.stringMatching(/^All 214 tests pass\. Shall I commit it\?/) }]);
    });
  } finally {
    service.end();
  }
});
