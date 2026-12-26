import type { Page } from "@playwright/test";

/**
 * `TRON_TEST_SLOW=6` makes every page so many times slower, like a phone or a busy computer. What a fast one draws in two
 * steps comes in one there, or the other way round, and faults show that hardly anybody would find otherwise.
 */
export async function slowDown(page: Page) {
  const rate = Number(process.env.TRON_TEST_SLOW);
  if (!rate) return;
  const browser = await page.context().newCDPSession(page);
  await browser.send("Emulation.setCPUThrottlingRate", { rate });
}
