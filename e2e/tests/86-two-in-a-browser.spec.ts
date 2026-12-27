import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { Agents } from "../helpers/agents";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { makeShop, REQUEST, THEIRS } from "../helpers/shop";

/** Two agents try the same where Tron runs as a server of its own. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

test("a browser lets two try on the computer that the server runs on, also when its page is loaded again", async ({ page }) => {
  const server = await TestServer.start();
  try {
    const agents = new Agents(server.home);
    const shop = makeShop(agents);
    await server.stop();
    await server.start(agents.env);
    await page.goto(await server.invite("?skip-setup=true"));
    const pane = page.locator(sel.activeTab);
    await expectScreen(pane.locator(".xterm-screen"), 15_000).toMatch(/\S/);
    await pane.locator(sel.boxText).fill("cd ~/Projects/shop");
    await pane.locator(sel.boxText).press("Enter");
    await expect(pane.getByTestId("pane-branch")).toHaveText("main", { timeout: 15_000 });
    await pane.locator(sel.keyMenu).click();
    await page.locator(sel.keyOption("two")).click();
    await pane.locator(sel.boxText).fill(REQUEST);
    await pane.locator(sel.boxText).press("Enter");
    const cards = pane.getByTestId("two-cards").getByRole("button");
    await expect(cards.first()).toContainText("I look at the cart first.", { timeout: 40_000 });
    await page.reload();
    await expect(pane.locator(sel.key)).toHaveText("Compare", { timeout: 40_000 });
    await expect(cards.first()).toContainText("1 file +2 −2");
    await pane.locator(sel.key).click();
    await expect(page.getByTestId("two-work")).toHaveCount(2);
    await pane.getByTestId("keep-which").getByRole("button", { name: /Claude Code/ }).click({ delay: 700 });
    await expect.poll(() => fs.readFileSync(path.join(shop, "src/cart.ts"), "utf8"), { timeout: 15_000 }).toBe(THEIRS);
    await expect(page.locator(".session-name")).toHaveText(["shop"]);
    expect(agents.asked()).toEqual([REQUEST]);
  } finally {
    await server.end();
  }
});
