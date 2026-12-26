import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";

/** Whoever writes Chinese, Japanese or Korean takes a word with Enter, leaves it with Escape and chooses it with the arrows. None of that is meant for Tron. */

/** A word that is still being written in the field that has the keys. */
async function writes(page: Page, letters: string) {
  const keys = await page.context().newCDPSession(page);
  await keys.send("Input.imeSetComposition", { text: letters, selectionStart: letters.length, selectionEnd: letters.length });
  return {
    press: async (key: string) => void (await page.keyboard.press(key), await page.waitForTimeout(300)),
    take: (word: string) => keys.send("Input.insertText", { text: word }),
  };
}

test.beforeEach(async ({ page }) => {
  await expectScreen(page.locator(".xterm-screen").first(), 15_000).toMatch(/\S/);
});

test("in the search, Enter takes the word and runs nothing", async ({ page }) => {
  await page.keyboard.press(keyOf("commandPalette"));
  const palette = page.getByTestId("command-palette");
  await expect(palette).toBeVisible();
  const word = await writes(page, "she zhi");
  await word.press("Enter");
  await word.press("Escape");
  await expect(palette).toBeVisible();
  await expect(page.locator(sel.settingsPane)).toBeHidden();
  await word.take("shop");
  await expect(palette.getByRole("combobox")).toHaveValue("shop");
});

test("a session is called what was written, and not what was half written", async ({ page }) => {
  const row = page.locator(".session-row").first();
  await row.locator(".session-open").dblclick();
  const field = row.getByRole("textbox", { name: "Session name" });
  await field.fill("");
  const word = await writes(page, "shang dian");
  await word.press("Enter");
  await expect(field).toBeVisible();
  await word.take("商店");
  await page.keyboard.press("Enter");
  await expect(row.locator(".session-name")).toHaveText("商店");
});

test("in the box, a word that is still written is neither sent nor lost", async ({ page }) => {
  const box = page.locator(sel.boxText);
  await box.click();
  const word = await writes(page, "ls");
  await word.press("Enter");
  await word.press("Escape");
  await expect(page.locator(sel.boxText)).toHaveValue(/^ls/);
  await expectScreen(page.locator(".xterm-screen").first()).not.toContain("ls");
  await word.take("echo 商店");
  await page.keyboard.press("Enter");
  await expectScreen(page.locator(".xterm-screen").first()).toMatch(/^商店/m);
});

test("Escape leaves the word, and not the page where it is written", async ({ page }) => {
  await page.locator(sel.connectMachine).click();
  const field = page.getByPlaceholder("user@host, a name, or a link");
  await field.click();
  const word = await writes(page, "gong si");
  await word.press("Escape");
  await expect(field).toBeVisible();
});
