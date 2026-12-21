import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { closeSettings, openSettings } from "../helpers/settings";

// The list of models comes from a live provider.
test.skip(!process.env.TEST_PROVIDER, "Skipped: TEST_PROVIDER env var is not set");

test("a starred model stays at the top, in settings and beside the box", async ({ page }) => {
  const model = process.env.TEST_MODEL!;
  await openSettings(page);
  const row = page.locator(sel.provider(process.env.TEST_PROVIDER!));
  await row.locator(sel.modelSelect).click();
  await page.locator(sel.customModelInput).fill(model);
  const star = page.getByRole("button", { name: `Keep ${model} at the top` });
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await closeSettings(page);

  await page.locator(sel.modelSelector).first().click();
  await expect(page.locator(sel.modelOption(model))).toBeVisible();
});
