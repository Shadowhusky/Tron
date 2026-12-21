import { expect, type Page } from "@playwright/test";
import { sel } from "./selectors";

/** Types a request and sends it the way that is asked for. */
export async function submit(page: Page, prompt: string, act: "agent" | "ask" | "plan" = "agent") {
  await page.locator(sel.keyMenu).click();
  await page.locator(sel.keyOption(act)).click();
  await page.locator(sel.boxText).fill(prompt);
  await page.locator(sel.boxText).press("Enter");
  const conversation = page.locator(sel.conversation);
  await expect(conversation).toBeVisible();
  return conversation;
}
