import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { isAgentRequest, startModel } from "../helpers/model";
import { expectScreen } from "../helpers/screen";
import { closeSettings, openSettings, useServer as asksServer } from "../helpers/settings";

/** Something goes on here although nobody sits at the computer. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const staysAwake = (app: ElectronApplication) =>
  app.evaluate(({ powerSaveBlocker }) => Array.from({ length: 100 }, (_, id) => id).some((id) => powerSaveBlocker.isStarted(id)));
const thread = (page: Page) => page.locator(".workspace-tab[data-active] [data-sheet='thread']");

/** An agent that thinks until it is told to answer. */
async function agentThatThinks(page: Page) {
  let answer = () => {};
  const model = await startModel(["far-model"], async (asked) => {
    if (!isAgentRequest(asked)) return "Orchard";
    await new Promise<void>((done) => (answer = done));
    return JSON.stringify({ tool: "final_answer", content: "The pears are picked." });
  });
  await asksServer(page, model.address, "far-model");
  return { answer: () => answer(), stop: () => model.stop() };
}

test("the computer does not fall asleep before the agent is done, unless somebody wants that", async ({ electronApp, page }) => {
  const agent = await agentThatThinks(page);
  try {
    expect(await staysAwake(electronApp)).toBe(false);
    await submit(page, "Pick the pears.");
    await expect.poll(() => staysAwake(electronApp)).toBe(true);
    agent.answer();
    await expect(thread(page)).toContainText("The pears are picked.");
    await expect.poll(() => staysAwake(electronApp)).toBe(false);

    await openSettings(page, "agent");
    const row = page.getByTestId("toggle-staysAwake");
    await expect(row).toHaveAttribute("aria-checked", "true");
    await row.click();
    await closeSettings(page);
    await submit(page, "Pick them again.");
    await expect(thread(page)).toContainText("Pick them again.");
    await page.waitForTimeout(1500);
    expect(await staysAwake(electronApp)).toBe(false);
    agent.answer();
  } finally {
    agent.stop();
  }
});

test("a phone that uses it keeps it awake", async ({ electronApp, page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await expectScreen(page.locator(".xterm-screen:visible").first()).toMatch(/\S/);
    expect(await staysAwake(electronApp)).toBe(false);
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await expectScreen(phone.locator(".xterm-screen:visible").first(), 15_000).toMatch(/\S/);
    await expect.poll(() => staysAwake(electronApp)).toBe(true);
  });
});

test("a window that nobody sees keeps its pace while the agent works", async ({ electronApp, page }) => {
  test.skip(process.env.SHOW_UI !== "true", "Without a screen no window is ever hidden.");
  const agent = await agentThatThinks(page);
  const ticksInThreeSeconds = async () => {
    await page.evaluate(() => {
      const counting = window as unknown as { ticks: number; counts?: ReturnType<typeof setInterval> };
      clearInterval(counting.counts);
      counting.ticks = 0;
      counting.counts = setInterval(() => counting.ticks++, 50);
    });
    await new Promise((done) => setTimeout(done, 3000));
    return page.evaluate(() => (window as unknown as { ticks: number }).ticks);
  };
  try {
    await submit(page, "Pick the pears.");
    await expect.poll(() => staysAwake(electronApp)).toBe(true);
    await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
    expect(await ticksInThreeSeconds()).toBeGreaterThan(20);
    agent.answer();
    await expect(thread(page)).toContainText("The pears are picked.");
    // Now it rests, as every hidden page does.
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("hidden");
    expect(await ticksInThreeSeconds()).toBeLessThan(10);
  } finally {
    agent.stop();
  }
});
