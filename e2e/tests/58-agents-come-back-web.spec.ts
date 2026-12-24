import { test, expect, type Page } from "@playwright/test";
import { Agents } from "../helpers/agents";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { onWindows } from "../helpers/shell";

/** The same for the sessions of a browser, which end with the server. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

let server: TestServer;
let agents: Agents;
test.beforeEach(async () => {
  server = await TestServer.start();
  agents = new Agents(server.home);
  await server.stop();
  await server.start(agents.env);
});
test.afterEach(() => server.end());

const screen = (page: Page) => page.locator(".xterm-screen:visible").first();
const names = (page: Page) => page.locator(".session-open");
async function talk(page: Page, words: string) {
  await screen(page).click();
  await page.keyboard.type("claude --verbose\n");
  await expectScreen(screen(page)).toMatch(/^❯ ?$/m);
  await page.keyboard.type(`${words}\n`);
  await expectScreen(screen(page)).toContain(`I looked into this: ${words}`);
}

for (const [when, back] of [
  ["is loaded again", (page: Page) => page.reload()],
  ["stays open", () => Promise.resolve()],
] as const) {
  test(`agents go on after the server has restarted, and the page ${when}`, async ({ page }) => {
    await page.goto(await server.invite("?skip-setup=true"));
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
    await expectScreen(screen(page), 15_000).toMatch(/\S/);
    await talk(page, "fix the login");
    await page.getByTestId("tab-create").click();
    await expect(names(page)).toHaveCount(2);
    await expectScreen(screen(page)).not.toContain("Claude Code");
    await talk(page, "write the docs");

    // Windows ends the server without a word to it, like a crash.
    if (onWindows) await page.waitForTimeout(2500);
    await server.stop();
    await server.start(agents.env);
    await back(page);
    const args = () => agents.starts.map(({ args }) => args);
    await expect.poll(args, { timeout: 30_000 }).toHaveLength(3);
    expect(args()[2]).toEqual(["--verbose", "--resume", expect.any(String)]);
    await expect(names(page)).toHaveText(["fix the login", "write the docs"]);
    await page.waitForTimeout(3000);
    expect(args()).toHaveLength(3);
    await names(page).first().click();
    await expect.poll(args, { timeout: 30_000 }).toHaveLength(4);
    await expectScreen(screen(page)).toMatch(/--resume [\s\S]*I looked into this: fix the login/);
  });
}
