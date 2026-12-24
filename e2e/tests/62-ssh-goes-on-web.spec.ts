import { test, expect, type Page } from "@playwright/test";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { onWindows } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";

/** The same for a browser, whose connections belong to the server. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });
test.skip(onWindows, "The other computer runs on this one, and its shell needs a Unix.");

let server: TestServer;
let machine: Awaited<ReturnType<typeof startMachine>>;
test.beforeEach(async () => {
  machine = await startMachine("$ ", undefined, true);
  server = await TestServer.start();
});
test.afterEach(async () => {
  await server.end();
  await machine.stop();
});

const screen = (page: Page) => page.locator(".xterm-screen:visible").first();
const ticks = async (page: Page) => (await screenText(screen(page))).match(/^tick-\d+/gm) ?? [];
const all = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `tick-${n}`);
const loop = (name: string) => `name=${name}; for i in 1 2 3 4 5 6 7 8 9; do echo tick-$i; sleep 0.5; done\n`;

test("a server's shell goes on over a break in the network, a restart of Tron's server and a reload", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto(await server.invite("?skip-setup=true"));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await connectTo(page, machine.address);
  await expectScreen(screen(page), 15_000).toMatch(/ \$ $/m);
  await screen(page).click();

  await page.keyboard.type(loop("kestrel"));
  await expect.poll(() => ticks(page)).toContain("tick-2");
  machine.breakNetwork();
  await expect(page.getByTestId("disconnected-banner")).toContainText("What runs there goes on.", { timeout: 15_000 });
  machine.mendNetwork();
  await expect(page.getByTestId("disconnected-banner")).toBeHidden({ timeout: 40_000 });
  await expect.poll(() => ticks(page), { timeout: 15_000 }).toEqual(all);

  await screen(page).click();
  await page.keyboard.type("clear\n");
  await expect.poll(() => ticks(page)).toEqual([]);
  await page.keyboard.type(loop("$name-again"));
  await expect.poll(() => ticks(page)).toContain("tick-2");
  await server.stop();
  await page.waitForTimeout(1500);
  await server.start();
  await expect.poll(() => ticks(page), { timeout: 60_000 }).toEqual(all);
  await page.reload();
  await expect.poll(() => ticks(page), { timeout: 30_000 }).toEqual(all);
  await screen(page).click();
  await page.keyboard.type("echo $name-$((40+2))\n");
  await expectScreen(screen(page), 15_000).toContain("kestrel-again-42");
  expect(machine.leftThere()).toHaveLength(1);
});
