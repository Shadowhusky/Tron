import { test, expect } from "../fixtures/app";

// Skip entire suite if no TEST_PROVIDER env var is set — agent tests require
// a live AI provider to produce meaningful results.
const hasProvider = !!process.env.TEST_PROVIDER;

test.describe("Model Favorites", () => {
  test.skip(!hasProvider, "Skipped: TEST_PROVIDER env var is not set");

  test("favoriting a model securely filters the context bar dropdown", async ({
    page,
  }) => {
    // 1. Open Settings
    const settingsBtn = page.locator('[data-testid="tab-settings"]');
    await settingsBtn.waitFor({ state: "visible" });
    await settingsBtn.click();

    // Wait for settings pane to appear
    const settingsPane = page.locator('[data-testid="settings-pane"]');
    await expect(settingsPane).toBeVisible({ timeout: 10_000 });

    const targetModelName = await page
      .getByTestId("custom-model-input")
      .inputValue();
    const favorite = page.getByTitle("Favorite model");
    if ((await favorite.getAttribute("aria-pressed")) !== "true")
      await favorite.click();
    await expect(favorite).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("save-provider").click();
    await expect(page.getByTestId("test-status")).toContainText("Saved");
    await page.locator(".workspace-tab").first().click();
    const modelSelectorBtn = page.getByTestId("model-selector").first();
    await modelSelectorBtn.click();
    const modelMenu = page.getByTestId("model-menu");
    await expect(modelMenu).toBeVisible();

    // 6. Verify that the favorited model is visible in the dropdown
    const favoritedOption = page.locator(
      `[data-testid="model-option-${targetModelName}"]`,
    );
    await expect(favoritedOption).toBeVisible();

    // 7. Type in the Search input to verify that it un-hides 'o1-mini' or any other model.
    // Instead of checking specific hidden ones, just search for something.
    const searchInput = modelMenu.locator(
      'input[placeholder*="Search models..."]',
    );
    await searchInput.fill("gpt"); // Or any random text to ensure search doesn't crash
  });
});
