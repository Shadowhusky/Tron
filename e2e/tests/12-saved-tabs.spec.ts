import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { expectTidy } from "../helpers/tidy";

const SAVED = '[data-testid^="saved-tab-load-"]';

async function openSaved(page: Page) {
  await page.locator(sel.tabCreateDropdown).click();
  await page.locator(sel.tabLoadSaved).click();
  const dialog = page.locator(sel.savedTabsModal);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function save(page: Page) {
  await page.locator(`${sel.tabBar} .session-row`).first().click({ button: "right" });
  await page.locator(sel.tabSaveRemote).click();
}

test.describe("Saved sessions", () => {
  test.beforeEach(async ({ page }) => {
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 10_000 });
  });

  test("a session can be saved from its menu and opened again", async ({ page }) => {
    await save(page);
    const dialog = await openSaved(page);
    const row = dialog.locator(SAVED).first();
    await expect(row).toContainText(/just now|ago/);
    await expectTidy(page, "saved sessions");
    const before = await page.locator(".workspace-tab").count();
    // At the word Open, where people press.
    const bar = dialog.locator(".saved-row .connect-bar").first();
    await bar.click({ position: { x: (await bar.boundingBox())!.width - 40, y: 28 } });
    await expect(dialog).toBeHidden();
    await expect(page.locator(".workspace-tab")).toHaveCount(before + 1);
  });

  test("a removed session can be put back until the list closes", async ({ page }) => {
    await save(page);
    const dialog = await openSaved(page);
    const rows = dialog.locator(SAVED);
    await expect(rows.first()).toBeVisible();
    const count = await rows.count();
    await dialog.getByRole("button", { name: /^Remove / }).first().click();
    await expect(rows).toHaveCount(count - 1);
    await dialog.getByRole("button", { name: "Undo" }).click();
    await expect(rows).toHaveCount(count);
  });

  test("the list closes with its button and with Escape", async ({ page }) => {
    const dialog = await openSaved(page);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await openSaved(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
