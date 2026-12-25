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
/** A window that nobody can see gets its timers once a minute in the end. Here every page counts as seen, so only the switch tells. */
const isSlowed = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.backgroundThrottling);
const both = async (app: ElectronApplication) => ({ awake: await staysAwake(app), slowed: await isSlowed(app) });
const thread = (page: Page) => page.locator(".workspace-tab[data-active] [data-sheet='thread']");

/** An agent that thinks until it is told to answer. */
async function agentThatThinks(page: Page) {
  const waiting: (() => void)[] = [];
  const model = await startModel(["far-model"], async (asked) => {
    if (!isAgentRequest(asked)) return "Orchard";
    await new Promise<void>((done) => waiting.push(done));
    return JSON.stringify({ tool: "final_answer", content: "The pears are picked." });
  });
  await asksServer(page, model.address, "far-model");
  return {
    /** Tron is at work a moment before the model hears of it. */
    answer: async () => {
      await expect.poll(() => waiting.length).toBeGreaterThan(0);
      waiting.pop()!();
    },
    stop: () => model.stop(),
  };
}

test("the computer stays awake and the window at its pace until the agent is done", async ({ electronApp, page }) => {
  const agent = await agentThatThinks(page);
  try {
    expect(await both(electronApp)).toEqual({ awake: false, slowed: true });
    await submit(page, "Pick the pears.");
    await expect.poll(() => both(electronApp)).toEqual({ awake: true, slowed: false });
    await agent.answer();
    await expect(thread(page)).toContainText("The pears are picked.");
    await expect.poll(() => both(electronApp)).toEqual({ awake: false, slowed: true });

    await openSettings(page, "agent");
    const row = page.getByTestId("toggle-staysAwake");
    await expect(row).toHaveAttribute("aria-checked", "true");
    await row.click();
    await closeSettings(page);
    await submit(page, "Pick them again.");
    // It keeps its pace all the same.
    await expect.poll(() => both(electronApp)).toEqual({ awake: false, slowed: false });
    await agent.answer();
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
    await expect.poll(() => both(electronApp)).toEqual({ awake: true, slowed: false });
  });
});
