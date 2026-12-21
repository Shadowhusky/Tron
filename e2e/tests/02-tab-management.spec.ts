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

  test("the cross on a row closes it", async ({ page }) => {
    const sessions = page.locator(sel.session);
    await page.locator(sel.tabCreate).click();
    await expect(sessions).toHaveCount(2);
    await sessions.last().hover();
    await page.locator(sel.sessionClose).last().click();
    await expect(sessions).toHaveCount(1);
  });

  test("the gear opens the settings and closes them again", async ({ page }) => {
    await page.locator(sel.tabSettings).click();
    await expect(page.locator(sel.settingsPane)).toBeVisible();
    await page.locator(sel.tabSettings).click();
    await expect(page.locator(sel.settingsPane)).toBeHidden();
  });
});
