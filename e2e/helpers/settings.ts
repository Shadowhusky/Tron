import { expect, type Page } from "@playwright/test";
import { sel } from "./selectors";

/** The gear closes the settings again, so it is only pressed while they are not on screen. */
export async function openSettings(page: Page, section = "models") {
  const pane = page.locator(sel.settingsPane);
  await expect(page.locator(sel.tabSettings)).toBeAttached({ timeout: 15_000 });
  if (!(await pane.isVisible())) await page.locator(sel.tabSettings).click();
  await expect(pane).toBeVisible({ timeout: 10_000 });
  await page.locator(sel.settingsNav(section)).click();
}

export async function closeSettings(page: Page) {
  await page.locator(sel.settingsBack).click();
  await expect(page.locator(sel.settingsPane)).toBeHidden();
}

/** Opens the row of a provider, wherever it is in the list. */
export async function openProvider(page: Page, id: string) {
  const row = page.locator(sel.provider(id));
  if (!(await row.isVisible())) await page.locator(sel.moreProviders).click();
  const name = row.locator("button.provider-name");
  if ((await name.getAttribute("aria-expanded")) === "false") await name.click();
  return row;
}

/** Points Tron at a server that speaks the OpenAI language and uses one of its models. */
export async function useServer(page: Page, address: string, model: string) {
  await openSettings(page);
  const row = await openProvider(page, "openai-compat");
  await row.locator(sel.baseUrlInput).fill(address);
  await row.locator(sel.baseUrlConfirm).click();
  await expect(row.locator(sel.modelSelect)).toContainText(model);
  await row.locator(sel.useProvider("openai-compat")).click();
  await expect(row).toContainText("In use");
  await closeSettings(page);
}
