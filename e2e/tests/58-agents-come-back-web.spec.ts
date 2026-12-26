import { test, expect, type Page } from "@playwright/test";
import { Agents } from "../helpers/agents";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { onWindows } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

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
const names = (page: Page) => page.locator(".session-name");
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

test("an old conversation is found by what was said in it, and read with its pictures", async ({ page }) => {
  const picture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const asked = [{ type: "text", text: "What is wrong on this page?" }, { type: "image", source: { type: "base64", media_type: "image/png", data: picture } }];
  agents.keeps(server.home, [["Fix the header", "It has the right height now."], [asked, "The kumquat stands in front of the price."]]);
  await page.addInitScript(() => localStorage.setItem("tron_theme", "light"));
  await page.goto(await server.invite("?skip-setup=true"));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("tab-create-dropdown").click();
  await page.getByTestId("open-past").click();
  await page.getByTestId("conversations-input").fill("kumquat price");
  await page.getByRole("option").filter({ hasText: "The kumquat stands in front of the price." }).click();
  const read = page.getByTestId("past-thread");
  await expect(read.locator("h3").last()).toHaveText("What is wrong on this page?");
  await expect(read.locator(".pictures img")).toHaveJSProperty("naturalWidth", 1);
  await page.waitForTimeout(400);
  if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/past-reading-light.png` });
  await expectTidy(page, "an old conversation in a browser");
  expect(agents.starts).toHaveLength(0);
});

