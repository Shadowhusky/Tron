import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents, type Turn } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";
import { slowDown } from "../helpers/slow";
import { expectTidy } from "../helpers/tidy";

/** What somebody sends to Claude Code stands in the conversation at once, long before that has written it down. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const TURNS: Record<string, Turn[]> = {
  "Fix the total in the cart": [{ uses: ["Bash", { command: "npm test", description: "Run the tests" }], got: "14 passed", takes: 12_000 }, { ends: "It was off by one." }],
  "Build it": [{ says: "I begin with the cart." }, { limit: { kind: "five_hour", until: Date.now() + 3_600_000, hasMenu: true } }],
};
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(400), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const talk = (page: Page) => page.locator(sel.conversation).locator("visible=true");
const heading = (page: Page) => talk(page).locator(".thread-head h3").last();
const newest = (page: Page) => talk(page).locator(".thread-part").last();
async function send(page: Page, text: string) {
  await page.locator(sel.boxText).locator("visible=true").fill(text);
  await page.locator(sel.key).locator("visible=true").tap();
}

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  agents = new Agents(path.join(profile, "home"));
  agents.turns(TURNS);
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  app = await launchTron(profile, { ...process.env, HOME: agents.home, SHELL: process.env.SHELL });
  page = await app.firstWindow();
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
  await terminal(page).click();
  await page.keyboard.type("claude\n");
  await expectScreen(terminal(page), 15_000).toMatch(/^❯ ?$/m);
  await page.keyboard.type("What is in this folder?\n");
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});

test("a request stands there as soon as it was sent, and stays where it is when the agent has it", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 15_000 });
    await slowDown(phone, { roundTrip: 3_000 });
    await phone.reload();
    await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 40_000 });

    // The words are there before the terminal, which tells who gets what is sent. So this waits, and does not go to Tron.
    await send(phone, "Is the total right?");
    await expect(heading(phone)).toHaveText("Is the total right?", { timeout: 15_000 });
    await expect(newest(phone)).toContainText("I looked into this: Is the total right?", { timeout: 20_000 });

    const from = Date.now();
    await send(phone, "Fix the total in the cart");
    await expect(heading(phone)).toHaveText("Fix the total in the cart");
    await expect(newest(phone)).toContainText("Sending");
    expect(Date.now() - from).toBeLessThan(2_500);
    await newest(phone).evaluate((el) => el.setAttribute("data-same", ""));
    await look(phone, "sent");
    await expectTidy(phone, "what was sent");

    await expect(newest(phone)).toContainText("Running npm test", { timeout: 20_000 });
    await expect(newest(phone)).toHaveAttribute("data-same", "");
    await expect(newest(phone)).not.toContainText("Sending");
    // It works now, so the next one waits.
    await send(phone, "Only the total");
    const next = newest(phone).locator(".step").filter({ hasText: "Only the total" });
    await expect(next).toContainText("Waits");
    await look(phone, "sent-waits");
    await expect(next).toContainText("Added", { timeout: 20_000 });
    await expect(next).toHaveCount(1);
    await expect(newest(phone)).toContainText("It was off by one.", { timeout: 40_000 });
  });
});

test("when nothing comes of it the page says so, and somebody who has looked at the terminal is rid of it", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 15_000 });
    await send(phone, "Build it");
    await expect(newest(phone)).toContainText("5-hour limit", { timeout: 15_000 });
    // Its menu is open in the terminal, and takes everything that is typed.
    await send(phone, "Are you there?");
    await expect(heading(phone)).toHaveText("Are you there?");
    await expect(newest(phone)).toContainText("Not picked up yet", { timeout: 15_000 });
    await look(phone, "sent-late");
    await expectTidy(phone, "what was not picked up");
    await newest(phone).getByRole("button", { name: "Show the terminal" }).tap();
    await expect(phone.locator(".shell-screen:not([data-waiting])").locator("visible=true").first()).toBeVisible();
    await phone.locator(sel.toggleConversation).locator("visible=true").tap();
    await expect(heading(phone)).toHaveText("Build it");
  });
});
