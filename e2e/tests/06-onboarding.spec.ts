import { type Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { startModel } from "../helpers/model";
import { sel } from "../helpers/selectors";
import { expectTidy } from "../helpers/tidy";

const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

async function startAfresh(page: Page) {
  await page.evaluate(() => {
    localStorage.removeItem("tron_configured");
    localStorage.removeItem("tron_tutorial_completed");
  });
  await page.reload();
  await expect(page.locator(sel.box).first()).toBeVisible({ timeout: 15_000 });
}

async function openSetup(page: Page) {
  await startAfresh(page);
  await page.evaluate(() => window.dispatchEvent(new Event("tron:setup")));
  const setup = page.locator(sel.onboardingWizard);
  await expect(setup).toBeVisible({ timeout: 15_000 });
  return setup;
}

test.describe("Setup", () => {
  test("stays away on a fresh start and opens from the palette", async ({ page }) => {
    await startAfresh(page);
    await expect(page.locator(sel.onboardingWizard)).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("tron:openCommandPalette")));
    await page.getByTestId("command-palette-input").fill("Set up a model");
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.onboardingWizard)).toBeVisible({ timeout: 15_000 });
  });

  test("the look comes first and can be opened again", async ({ page }) => {
    const setup = await openSetup(page);
    const looks = page.locator(sel.setupStep("looks"));
    await expect(looks).toHaveAttribute("data-state", "open");
    for (const theme of ["light", "system", "modern", "dark"]) {
      await setup.locator(sel.themeButton(theme)).click();
      await expect.poll(() => stored(page, "tron_theme")).toBe(theme);
    }

    await page.locator(sel.onboardingNext).click();
    await expect(looks).toHaveAttribute("data-state", "done");
    await expect(page.locator(sel.setupStep("model"))).toHaveAttribute("data-state", "open");

    await looks.getByRole("button").first().click();
    await expect(looks).toHaveAttribute("data-state", "open");
  });

  test("a model that is not on this computer can be connected", async ({ page }) => {
    await openSetup(page);
    await page.locator(sel.onboardingNext).click();
    const others = page.locator(sel.setupOthers);
    const more = page.locator(sel.setupMore);
    await expect(others.or(more)).toBeVisible({ timeout: 15_000 });
    if (await more.isVisible()) await more.click();
    await page.locator(sel.setupConnect("openai")).click();
    await expect(page.locator(sel.setupStep("model")).locator(sel.apiKeyInput)).toBeVisible();
  });

  test("a server that does not say which models it has lets one be named", async ({ page }) => {
    const server = await startModel([]);
    try {
      await openSetup(page);
      await page.locator(sel.onboardingNext).click();
      const others = page.locator(sel.setupOthers);
      const more = page.locator(sel.setupMore);
      await expect(others.or(more)).toBeVisible({ timeout: 15_000 });
      if (await more.isVisible()) await more.click();
      await page.locator(sel.setupConnect("openai-compat")).click();
      const step = page.locator(sel.setupStep("model"));
      await step.locator(sel.baseUrlInput).fill(server.address);
      await step.locator(sel.baseUrlConfirm).click();
      const row = page.getByTestId("setup-openai-compat");
      await expect(row).toContainText("It does not say which models it has.");
      await expectTidy(page, "a server without a list of models");
      const size = page.viewportSize() ?? { width: 1200, height: 800 };
      await page.setViewportSize({ width: 390, height: 780 });
      await expectTidy(page, "a server without a list of models, on a phone");
      const model = row.getByTestId("setup-model");
      await expect(model).toBeFocused();
      await row.getByRole("button", { name: "Use", exact: true }).click();
      await expect(model).toHaveAttribute("aria-invalid", "true");
      await page.keyboard.type("quiet-model");
      await page.keyboard.press("Enter");
      await expect(row).toContainText("Replied in");
      await expect(page.locator(sel.setupStep("try"))).toHaveAttribute("data-state", "open");
      await expectTidy(page, "a server with a long name, on a phone");
      await page.setViewportSize(size);
    } finally {
      server.stop();
    }
  });

  for (const way of ["the button", "Escape"]) {
    test(`skipping with ${way} keeps the model that was set`, async ({ page }) => {
      const setup = await openSetup(page);
      const before = await stored(page, "tron_ai_config");
      await page.locator(sel.onboardingNext).click();
      if (way === "Escape") await page.keyboard.press("Escape");
      else await page.locator(sel.onboardingSkip).click();
      await expect(setup).toHaveCount(0);
      expect(await stored(page, "tron_configured")).toBe("true");
      expect(await stored(page, "tron_ai_config")).toEqual(before);
    });
  }
});

test("the tour goes from step to step and can be left at any of them", async ({ page }) => {
  const start = () => page.evaluate(() => window.dispatchEvent(new Event("tron:tutorial")));
  const tour = page.locator(sel.tour);
  await start();
  await expect(tour).toContainText("Your sessions");
  await page.locator(sel.tourNext).click();
  await expect(tour).toContainText("Type here");
  await page.keyboard.press("ArrowLeft");
  await expect(tour).toContainText("Your sessions");
  await page.keyboard.press("Escape");
  await expect(tour).toHaveCount(0);
});
