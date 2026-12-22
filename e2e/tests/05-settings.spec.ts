import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { closeSettings, openProvider, openSettings } from "../helpers/settings";

const SECTIONS = ["models", "agent", "appearance", "machines", "remote-access", "shortcuts", "updates", "storage"];

test.describe("Settings", () => {
  test.beforeEach(async ({ page }) => {
    await openSettings(page);
  });

  test("every section opens", async ({ page }) => {
    for (const section of SECTIONS) {
      const nav = page.locator(sel.settingsNav(section));
      await nav.click();
      await expect(nav).toHaveAttribute("aria-current", "page");
      await expect(page.locator(sel.settingsPane).getByRole("heading", { level: 1 }).first()).toHaveText((await nav.innerText()).trim());
    }
  });

  test("the way back leads to the session", async ({ page }) => {
    await closeSettings(page);
    await expect(page.locator(".xterm:visible").first()).toBeVisible();
  });

  test("the look changes at once and is kept", async ({ page }) => {
    await openSettings(page, "appearance");
    for (const theme of ["light", "system", "modern", "dark"]) {
      await page.locator(sel.themeButton(theme)).click();
      expect(await page.evaluate(() => localStorage.getItem("tron_theme"))).toBe(theme);
    }
  });

  test("a change right before the window goes is kept", async ({ page }) => {
    await openSettings(page, "agent");
    const names = page.getByTestId("toggle-aiTabTitles");
    const before = await names.getAttribute("aria-checked");
    // Sooner than anything is written, which takes a moment in case more changes follow.
    await Promise.all([
      page.waitForEvent("load"),
      names.evaluate((el: HTMLElement) => {
        el.click();
        setTimeout(() => location.reload(), 30);
      }),
    ]);
    await openSettings(page, "agent");
    await expect(names).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
  });

  test("a provider that needs a key asks for one, a server asks for its address", async ({ page }) => {
    const anthropic = await openProvider(page, "anthropic");
    await expect(anthropic.locator(sel.apiKeyInput)).toBeVisible();
    await expect(anthropic.locator(sel.baseUrlInput)).toHaveCount(0);

    const server = await openProvider(page, "openai-compat");
    await expect(server.locator(sel.baseUrlInput)).toBeVisible();
    await expect(server.locator(sel.apiKeyInput)).toBeVisible();
  });

  test("what was typed stays when another row is opened, and is not saved", async ({ page }) => {
    const stored = () => page.evaluate(() => localStorage.getItem("tron_ai_config"));
    const before = await stored();
    let row = await openProvider(page, "anthropic");
    await row.locator(sel.apiKeyInput).fill("test-draft");
    await openProvider(page, "openai");
    row = await openProvider(page, "anthropic");
    await expect(row.locator(sel.apiKeyInput)).toHaveValue("test-draft");
    expect(await stored()).toEqual(before);
  });
});
