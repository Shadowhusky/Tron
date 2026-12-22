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

  test("one key can call Tron from any app, once somebody chooses it", async ({ page, electronApp }) => {
    // Really taking keys would take them from whoever is at the computer.
    await electronApp.evaluate(({ app, BrowserWindow, globalShortcut }) => {
      const seen = { keys: [] as string[], call: () => {}, did: [] as string[], free: true };
      Object.assign(globalThis, { seen });
      globalShortcut.unregisterAll = () => void (seen.keys = []);
      globalShortcut.register = (keys, call) => {
        if (seen.free) Object.assign(seen, { keys: [keys], call });
        return seen.free;
      };
      app.hide = () => void seen.did.push("away");
      const [window] = BrowserWindow.getAllWindows();
      window.minimize = () => void seen.did.push("away");
      window.isFocused = () => seen.did.length % 2 === 0;
    });
    const seen = () => electronApp.evaluate(() => (globalThis as unknown as { seen: { keys: string[]; did: string[] } }).seen);
    const keys = page.locator(sel.hotkeyButton("summon"));
    await expect(keys).toContainText("None");
    await keys.click();
    await page.keyboard.press("Control+Alt+Space");
    await expect.poll(async () => (await seen()).keys).toEqual(["Control+Alt+Space"]);
    // In front it steps aside.
    await electronApp.evaluate(() => (globalThis as unknown as { seen: { call: () => void } }).seen.call());
    expect((await seen()).did).toEqual(["away"]);

    await electronApp.evaluate(() => void ((globalThis as unknown as { seen: { free: boolean } }).seen.free = false));
    await keys.click();
    await page.keyboard.press("Control+Alt+J");
    await expect(keys).toContainText("Another app has these keys");
    await keys.click();
    await page.getByRole("button", { name: "No keys" }).click();
    await expect(keys).toContainText("None");
    await expect(keys).not.toContainText("Another app");
    expect((await seen()).keys).toEqual([]);
  });
});
