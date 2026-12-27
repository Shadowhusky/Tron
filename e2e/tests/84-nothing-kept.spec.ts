import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, launchTron, quitTron, test, VERSION } from "../fixtures/app";
import { servingFromApp } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";
import { removeFolder } from "../helpers/shell";

/** A browser can refuse to keep anything for a page, or be full. Tron works all the same, for as long as its page is open. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
async function run(page: Page, command: string, shows: string) {
  const box = page.locator(sel.activeTab).locator(sel.boxText);
  await box.fill(command);
  await box.press("Enter");
  await expectScreen(terminal(page), 15_000).toContain(shows);
}
const isWhole = async (page: Page) => {
  await expect(page.getByText("ran into a problem")).toHaveCount(0);
  await expect(page.getByText("stopped working")).toHaveCount(0);
};

const BROWSERS = {
  "keeps nothing for a page": ["localStorage", "sessionStorage", "serviceWorker"],
  "keeps nothing but for a visit": ["localStorage"],
  "keeps nothing for a visit": ["sessionStorage"],
  "has no room left": ["room"],
};
for (const [what, refused] of Object.entries(BROWSERS)) {
  test(`a browser that ${what} shows Tron all the same`, async ({ page: app, browser }) => {
    await servingFromApp(app, async (url, ipc) => {
      const page = await (await browser.newContext()).newPage();
      const errors: string[] = [];
      page.on("pageerror", ({ message }) => errors.push(message));
      await page.addInitScript((refused) => {
        const refuse = (owner: object, name: string) =>
          Object.defineProperty(owner, name, { get() { throw new DOMException("The operation is insecure.", "SecurityError"); } });
        for (const name of refused) {
          if (name === "room") Storage.prototype.setItem = () => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
          else refuse(name === "serviceWorker" ? navigator : window, name);
        }
      }, refused);
      const { code } = await ipc<{ code: string }>("devices.code");
      await page.goto(`${url}/?skip-setup=true#${code}`);
      await expect(page.locator(sel.boxText)).toBeVisible({ timeout: 15_000 });
      await run(page, "echo here-$((40+2))", "here-42");
      await openSettings(page, "appearance");
      await page.locator(sel.themeButton("light")).click();
      await expect(page.locator("html")).toHaveClass(/light/);
      await isWhole(page);
      if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/kept-${refused.join("-")}.png` });
      expect(errors).toEqual([]);
      await page.context().close();
    });
  });
}

test("with its storage full, the app takes new sessions and has them again after a restart", async () => {
  const profile = fs.realpathSync(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark" }));
  try {
    let app = await launchTron(profile);
    let page = await app.firstWindow();
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
    await page.evaluate(() => {
      for (let i = 0, size = 4_000_000; size; i++) {
        try {
          localStorage.setItem(`full-${i}`, "x".repeat(size));
        } catch {
          size = Math.floor(size / 2);
        }
      }
    });
    await page.locator(sel.tabCreate).click();
    await expect(page.locator(sel.session)).toHaveCount(2);
    await run(page, "echo full-$((40+2))", "full-42");
    await isWhole(page);
    await quitTron(app);

    app = await launchTron(profile);
    page = await app.firstWindow();
    await expect(page.locator(sel.session)).toHaveCount(2, { timeout: 15_000 });
    // Windows starts a shell on an empty screen, so what was there before is above it.
    const all = () => terminal(page).evaluate((el) => window.__tronScreen!(el.closest<HTMLElement>("[data-pane-session]")!.dataset.paneSession!, 200));
    await expect.poll(all, { timeout: 15_000 }).toContain("full-42");
    await isWhole(page);
    await quitTron(app);
  } finally {
    removeFolder(profile);
  }
});
