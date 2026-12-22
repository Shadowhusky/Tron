import { test, expect } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { sel } from "../helpers/selectors";

test("a draft stays with its session", async ({ page }) => {
  const box = page.locator(sel.boxText).locator("visible=true");
  await box.fill("a draft for later");
  await page.locator(sel.tabCreate).click();
  await expect(box).toHaveValue("");
  await page.locator(sel.session).first().click();
  await expect(box).toHaveValue("a draft for later");
});

test("a split gives both shells a place of their own", async ({ page }) => {
  await page.locator(sel.boxText).click();
  await page.keyboard.press(keyOf("splitHorizontal"));
  await expect(page.locator(".xterm-screen").locator("visible=true")).toHaveCount(2);
  await expect(page.getByTestId("maximize-pane").locator("visible=true")).toHaveCount(2);
});

test("the palette and the overview open and close with keys", async ({ page }) => {
  await page.keyboard.press(keyOf("commandPalette"));
  await expect(page.getByRole("combobox", { name: /find/i })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press(keyOf("overview"));
  await expect(page.getByTestId("overview")).toBeVisible();
  // The palette that has just closed may give the focus back only now.
  await page.locator(sel.boxText).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("overview")).toBeHidden();
});
