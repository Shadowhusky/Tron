import { test, expect } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";

const ACTIONS = ["openSettings", "toggleOverlay", "stopAgent", "clearTerminal", "clearAgent", "cycleMode", "forceAgent", "forceCommand"];

test.describe("Shortcuts", () => {
  test.beforeEach(async ({ page }) => {
    await openSettings(page, "shortcuts");
  });

  test("every action has its keys", async ({ page }) => {
    for (const action of ACTIONS) await expect(page.locator(sel.hotkeyButton(action))).toBeVisible();
  });

  test("Escape keeps the keys as they were", async ({ page }) => {
    const keys = page.locator(sel.hotkeyButton("toggleOverlay"));
    const before = await keys.innerText();
    await keys.click();
    const recorder = page.getByText("Press the new keys");
    await expect(recorder).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(recorder).toHaveCount(0);
    expect(await keys.innerText()).toBe(before);
  });

  test("new keys are taken, and all of them can be put back", async ({ page }) => {
    const keys = page.locator(sel.hotkeyButton("clearTerminal"));
    const before = (await keys.textContent()) ?? "";
    await keys.click();
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByText("Press the new keys")).toHaveCount(0);
    await expect(keys).not.toHaveText(before);

    await page.getByTestId("reset-hotkeys").click();
    await page.getByTestId("confirm-reset-hotkeys").click();
    await expect(keys).toHaveText(before);
  });

  test("keys that are taken are not given away without asking", async ({ page }) => {
    const taken = await page.locator(sel.hotkeyButton("openSettings")).innerText();
    await page.locator(sel.hotkeyButton("clearTerminal")).click();
    await page.keyboard.press(keyOf("openSettings"));
    await expect(page.getByTestId("swap-keys")).toBeVisible();
    await page.keyboard.press("Escape");
    expect(await page.locator(sel.hotkeyButton("openSettings")).innerText()).toBe(taken);
  });
});
