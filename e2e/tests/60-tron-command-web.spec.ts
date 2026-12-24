import { test, expect, type Page } from "@playwright/test";
import { Agents } from "../helpers/agents";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";

/** The same for the sessions of a browser, whose shells belong to the server. */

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

test("an agent asks in the browser, also after the page was loaded again", async ({ page }) => {
  await page.goto(await server.invite("?skip-setup=true"));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(screen(page), 15_000).toMatch(/\S/);
  await screen(page).click();
  await page.keyboard.type("claude\n");
  await expectScreen(screen(page)).toMatch(/^❯ ?$/m);
  await page.keyboard.type('!tron run --wait --name greets "echo from-$((40+2))"\n');
  const question = page.getByTestId("approval");
  await expect(question).toContainText("Let Claude Code run this in a terminal of its own?");
  await page.reload();
  await expect(question).toContainText("echo from-42", { timeout: 15_000 });
  await page.waitForTimeout(600);
  await page.getByTestId("approval-allow").click();
  await expect.poll(() => agents.used.at(-1), { timeout: 30_000 }).toMatchObject({ out: expect.stringMatching(/^from-42$/m), code: 0 });
  await expect(names(page)).toHaveCount(2);
  await expect(names(page).nth(1)).toHaveText("greets");
  await expect(question).toHaveCount(0);

  await screen(page).click();
  await page.keyboard.type("!tron close greets\n");
  await expect(names(page)).toHaveCount(1);
});
