import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";

test("a look is still there after a restart", async ({ page }) => {
  const stored = () => page.evaluate(() => localStorage.getItem("tron_theme"));
  await openSettings(page, "appearance");
  await page.locator(sel.themeButton("modern")).click();
  await expect.poll(stored).toBe("modern");

  await page.reload();
  await openSettings(page, "appearance");
  expect(await stored()).toBe("modern");
  await expect(page.locator(sel.themeButton("modern")).getByRole("radio")).toBeChecked();
});
