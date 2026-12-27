import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { makeProject } from "../helpers/project";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows, quoted, removeFolder } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";

/** A session belongs to the folder where its shell is now, also when nobody looks and when Tron ends in the same moment. */

let profile: string;
let project: ReturnType<typeof makeProject>;
let app: ElectronApplication;
let page: Page;
const place = () => page.locator(sel.activeTab).getByTestId("cwd-display");

test.beforeEach(async () => {
  project = makeProject();
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  await open();
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
  project.clean();
});
async function open() {
  app = await launchTron(profile);
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(page.locator(".xterm-screen:visible").first(), 15_000).toMatch(/\S/);
}

test("one that is left right away knows where its shell has gone", async () => {
  // PowerShell says where it is only at its prompt.
  await typeInTerminal(page, `cd ${quoted(project.top)}${onWindows ? "" : " && cat"}`);
  await page.getByTestId("tab-create").click();
  const rows = page.locator(".session-row");
  await expect(rows.nth(1)).toHaveAttribute("data-here");
  await expect(rows.nth(0).locator(".session-name")).toHaveText("checkout", { timeout: 10_000 });
});

test("one comes back in the folder it was in when Tron ended", async () => {
  const kept = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => /layout/i.test(key))!)!).sessionCwds));
  await typeInTerminal(page, `cd ${quoted(project.top)}`);
  await expect(page.getByTestId("pane-branch")).toHaveText("main", { timeout: 10_000 });
  // No later than the prompt that says so.
  expect(await kept()).toEqual([project.top]);
  await quitTron(app);
  await open();
  await expect(place()).toContainText("checkout", { timeout: 15_000 });
});
