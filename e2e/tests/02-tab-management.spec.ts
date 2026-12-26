import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";

test.describe("Sessions", () => {
  test("plus starts another one, and pressing a row goes to it", async ({ page }) => {
    const sessions = page.locator(sel.session);
    await expect(sessions).toHaveCount(1);
    await page.locator(sel.tabCreate).click();
    await expect(sessions).toHaveCount(2);
    await expect(sessions.nth(1)).toHaveAttribute("aria-current", "page");
    await sessions.first().click();
    await expect(sessions.first()).toHaveAttribute("aria-current", "page");
    await expect(page.locator(sel.boxText).locator("visible=true")).toHaveCount(1);
  });

  test("the cross on a row closes it, and so does the middle button of the mouse", async ({ page }) => {
    const sessions = page.locator(sel.session);
    await page.locator(sel.tabCreate).click();
    await page.locator(sel.tabCreate).click();
    await expect(sessions).toHaveCount(3);
    await sessions.last().hover();
    await page.locator(sel.sessionClose).last().click();
    await expect(sessions).toHaveCount(2);
    await sessions.first().click({ button: "middle" });
    await expect(sessions).toHaveCount(1);
  });

  test("a session that starts slowly takes nobody away from where they went meanwhile", async ({ page }) => {
    const sessions = page.locator(sel.session);
    await expect(sessions).toHaveCount(1);
    await page.evaluate(() => {
      const ipc = window.electron.ipcRenderer;
      const { invoke } = ipc;
      ipc.invoke = async (channel, ...data) => {
        if (channel === "terminal.create") await new Promise((done) => setTimeout(done, 1500));
        return invoke(channel, ...data);
      };
    });
    await page.locator(sel.tabCreate).click();
    await page.locator(sel.tabSettings).click();
    await expect(page.locator(sel.settingsPane)).toBeVisible();
    await expect(sessions).toHaveCount(2);
    await page.waitForTimeout(300);
    await expect(page.locator(sel.settingsPane)).toBeVisible();
    await page.locator(sel.tabSettings).click();

    // Whoever waits for them is taken along, to the last one.
    await page.locator(sel.tabCreate).click();
    await page.locator(sel.tabCreate).click();
    await expect(sessions).toHaveCount(4);
    await expect(sessions.last()).toHaveAttribute("aria-current", "page");
  });

  test("the gear opens the settings and closes them again", async ({ page }) => {
    await page.locator(sel.tabSettings).click();
    await expect(page.locator(sel.settingsPane)).toBeVisible();
    await page.locator(sel.tabSettings).click();
    await expect(page.locator(sel.settingsPane)).toBeHidden();
  });
});
