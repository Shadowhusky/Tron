import { expect, type Page } from "@playwright/test";
import { sel } from "./selectors";

/** Types a request in the session on screen and sends it the way that is asked for. */
export async function submit(page: Page, prompt: string, act: "agent" | "ask" | "plan" = "agent") {
  const shown = (selector: string) => page.locator(selector).locator("visible=true");
  await shown(sel.keyMenu).click();
  await page.locator(sel.keyOption(act)).click();
  await shown(sel.boxText).fill(prompt);
  await shown(sel.boxText).press("Enter");
  const conversation = shown(sel.conversation);
  await expect(conversation).toBeVisible();
  return conversation;
}
