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

/** An agent starts in a project where somebody has worked with one before, without a line that anybody types. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const rows = (page: Page) => page.getByTestId("projects").getByRole("option");

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
const folder = (name: string) => path.join(agents.home, "Projects", name);
test.beforeEach(async () => {
  profile = fs.realpathSync(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
  agents = new Agents(path.join(profile, "home"));
  for (const name of ["orchard", "shop"]) {
    fs.mkdirSync(folder(name), { recursive: true });
    agents.keeps(folder(name), [[`Look at the ${name}`, "Done."]]);
    // The last one comes first, so they may not be of the same moment.
    await new Promise((done) => setTimeout(done, 50));
  }
  agents.keeps(folder("gone"), [["A folder that is not there any more", "Done."]]);
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark" }));
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});

test("one press in the menu shows the projects, and a second one starts the agent there", async () => {
  await page.getByTestId("tab-create-dropdown").click();
  await page.getByTestId("start-agent").click();
  await expect(rows(page)).toHaveText([/^shopClaude Code in .*Projects/, /^orchardClaude Code in .*Projects/, /^Another folderClaude Code/]);
  await expectTidy(page, "projects to start an agent in");
  await look(page, "start-agent");
  await page.keyboard.type("orch");
  await page.keyboard.press("Enter");
  await expectScreen(terminal(page), 20_000).toContain("Claude Code v");
  expect(agents.starts).toEqual([{ name: "claude", args: [], cwd: folder("orchard") }]);

  // It is also there among everything else, and the first letters are enough.
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchEvent(new Event("tron:openCommandPalette")));
  await expect(page.getByTestId("command-palette-input")).toBeFocused();
  await page.keyboard.type("shop");
  await expect(page.getByTestId("command-palette").getByRole("option", { name: /^shop Claude Code in/ })).toBeVisible();
});

test("on a phone two taps start an agent, and its conversation is there to write in", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expectScreen(terminal(phone), 15_000).toMatch(/\S/);
    await phone.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    await phone.getByTestId("tab-create-dropdown").tap();
    await phone.getByTestId("start-agent").tap();
    await expect(rows(phone).first()).toContainText("shop");
    await expectTidy(phone, "projects to start an agent in, on a phone");
    await look(phone, "start-agent-phone");
    await rows(phone).first().tap();
    await expect(phone.getByRole("combobox", { name: "What you type goes to Claude Code" }).locator("visible=true")).toBeVisible({ timeout: 20_000 });
    await look(phone, "start-agent-phone-there");
    // The box says so as soon as the agent is on its way.
    await expect.poll(() => agents.starts).toEqual([{ name: "claude", args: [], cwd: folder("shop") }]);
    // It is a session of the app as well.
    await expect(page.locator(".session-row")).toHaveCount(2);
  });
});
