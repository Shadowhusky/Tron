import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, launchTron, quitTron, test } from "../fixtures/app";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";
import { count, onWindows, removeFolder } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";

const isMac = process.platform === "darwin";
const FIND = isMac ? "Meta+f" : "Control+Shift+F";
const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true");

test("a word is found in the terminal from anywhere, with how often it is there", async ({ page }) => {
  await typeInTerminal(page, count(1, 300));
  await expectScreen(screen(page)).toContain("300");
  await page.locator(sel.boxText).focus();
  await page.keyboard.press(FIND);
  const find = page.locator('[data-testid="terminal-find"]');
  const field = find.getByRole("textbox");
  await expect(field).toBeFocused();
  await page.keyboard.type("29");
  // 29, 129, 229 and 290 to 299.
  await expect(find.locator("output")).toHaveText(/^\d+ of 13$/);
  const first = await find.locator("output").textContent();
  await page.keyboard.press("Enter");
  await expect(find.locator("output")).not.toHaveText(first!);
  await page.keyboard.press("Shift+Enter");
  await expect(find.locator("output")).toHaveText(first!);
  await field.fill("129");
  await expect(find.locator("output")).toHaveText("1 of 1");
  await expectScreen(screen(page)).toMatch(/^129$/m);
  await field.fill("no such word");
  await expect(find.locator("output")).toHaveText("None");
  await field.fill("129");

  // Back to what was being written, and the next time it starts with the same word.
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
  await expect(page.locator(sel.boxText)).toBeFocused();
  await page.keyboard.press(FIND);
  await expect(field).toHaveValue("129");
  await expect(find.locator("output")).toHaveText("1 of 1");
});

test("whoever types on after the shortcut loses no letter, and the menu and the palette open it too", async ({ page }) => {
  await typeInTerminal(page, "echo 'hello world'");
  await expectScreen(screen(page)).toMatch(/^hello world$/m);
  await page.locator(sel.boxText).focus();
  const find = page.locator('[data-testid="terminal-find"]');
  const field = find.getByRole("textbox");
  // On a slow computer the letters come while the page is still working.
  await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 8 });
  for (const open of [
    () => page.keyboard.press(FIND),
    async () => {
      await screen(page).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Find" }).click();
    },
    async () => {
      await page.keyboard.press(isMac ? "Meta+p" : "Control+Shift+P");
      await page.keyboard.type("find in the");
      await expect(page.getByRole("option", { name: "Find in the terminal", selected: true })).toBeVisible();
      await page.keyboard.press("Enter");
    },
  ]) {
    await open();
    await page.keyboard.type("world");
    await expect(field).toHaveValue("world");
    // By then whatever it was opened from is gone.
    await page.waitForTimeout(500);
    await expect(field).toBeFocused();
    await expect(page.locator(sel.boxText)).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(find).toHaveCount(0);
  }
});

test("Ctrl+F belongs to the program in the terminal", async ({ page }) => {
  test.skip(onWindows, "There is no less.");
  await typeInTerminal(page, "seq 1 500 | less");
  await expectScreen(screen(page)).toMatch(/^1$/m);
  await screen(page).click();
  await page.keyboard.press("Control+f");
  await expect.poll(async () => Number((await screenText(screen(page))).trim().split("\n")[0])).toBeGreaterThan(5);
  await expect(page.locator('[data-testid="terminal-find"]')).toHaveCount(0);
  await page.keyboard.press("q");
});

test("everything gets bigger and smaller, stays sharp and in place, and is so the next time", async ({ page, electronApp }) => {
  const measure = () =>
    page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>(".xterm-screen")!;
      return { dots: devicePixelRatio, width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth, room: shell.closest(".shell")!.clientHeight - shell.clientHeight };
    });
  await expect(screen(page)).toBeVisible();
  const normal = await measure();
  await page.locator(sel.boxText).focus();
  await page.keyboard.press("ControlOrMeta+=");
  await page.keyboard.press("ControlOrMeta+=");
  await expect.poll(async () => (await measure()).dots / normal.dots).toBeCloseTo(1.25, 2);
  const bigger = await measure();
  expect(bigger.width / normal.width).toBeCloseTo(1 / 1.25, 1);
  expect(bigger.overflow).toBe(0);
  // The terminal fits its new room: less than a row is left over.
  await expect.poll(async () => (await measure()).room).toBeLessThan(40);

  await openSettings(page, "appearance");
  await expect(page.locator('[data-testid="size-slider"]')).toBeVisible();
  await expect(page.locator(".settings-group")).toContainText("125%");
  await page.getByRole("button", { name: "Back to the normal size" }).click();
  await expect.poll(async () => (await measure()).dots).toBe(normal.dots);

  await page.keyboard.press("ControlOrMeta+-");
  await expect.poll(async () => (await measure()).dots / normal.dots).toBeCloseTo(0.9, 2);
  const profile = await electronApp.evaluate(({ app }) => app.getPath("userData"));
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(profile, "tron.config.json"), "utf8")).size).toBe(0.9);
});

test("the window opens in the size that was chosen", async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tron-size-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ size: 1.5, configured: true, tutorialCompleted: true, theme: "dark" }));
  const app = await launchTron(profile);
  try {
    const page = await app.firstWindow();
    const terminal = page.locator(".xterm-screen").first();
    await expect(terminal).toBeVisible({ timeout: 15_000 });
    const { width } = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentBounds());
    const ratio = async () => Math.round((width / (await page.evaluate(() => innerWidth))) * 100);
    expect(await ratio()).toBe(150);
    // The page must not name another size while it still reads the settings, or everything jumps.
    await app.evaluate(({ ipcMain }) => {
      const told: unknown[] = ((globalThis as unknown as { told: unknown[] }).told = []);
      ipcMain.on("window.size", (_, size) => told.push(size));
    });
    await page.reload();
    await expect(terminal).toBeVisible({ timeout: 15_000 });
    const told = () => app.evaluate(() => (globalThis as unknown as { told: unknown[] }).told);
    await expect.poll(told).toContain(1.5);
    expect(new Set(await told())).toEqual(new Set([1.5]));
    expect(await ratio()).toBe(150);
  } finally {
    await quitTron(app);
    await removeFolder(profile);
  }
});

test("the window has its buttons where the system does not draw a frame", async ({ page }) => {
  test.skip(isMac, "A Mac draws them on its own.");
  const overlay = await page.evaluate(() => {
    const { windowControlsOverlay: buttons } = navigator as unknown as { windowControlsOverlay: { visible: boolean; getTitlebarAreaRect(): DOMRect } };
    const { width, height } = buttons.getTitlebarAreaRect();
    return { visible: buttons.visible, height, free: innerWidth - width, strip: getComputedStyle(document.querySelector(".app")!, "::before").height };
  });
  expect(overlay).toMatchObject({ visible: true, height: 36, strip: "36px" });
  expect(overlay.free).toBeGreaterThan(60);
});
