import { expect, type Page, type Route } from "@playwright/test";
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

/** One finished reply of a server that speaks the OpenAI language. */
export const reply = (route: Route, content: string) =>
  route.fulfill({
    contentType: "text/event-stream",
    body: `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
  });

/** Requests of the agent carry its tools, so they are longer than the ones that name a session. */
export const isAgentRequest = (route: Route) => (route.request().postData() ?? "").length > 2500;
