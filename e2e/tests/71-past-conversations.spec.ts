import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** Whatever somebody has talked about with an agent can be found again, and gone on with. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const PALETTE = process.platform === "darwin" ? "Meta+p" : "Control+Shift+P";
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const row = (page: Page, text: string | RegExp) => page.getByRole("option").filter({ hasText: text });

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
let shop: string;
test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  agents = new Agents(path.join(profile, "home"));
  shop = path.join(fs.realpathSync.native(agents.home), "shop");
  fs.mkdirSync(shop);
  agents.keeps(shop, [["Fix the total in the cart", "It was off by one."], ["Now round every price to five cents", "Done, in all three places."]]);
  agents.keeps(fs.realpathSync.native(agents.home), [["Why is the login page so slow?", "It loads the whole list."]]);
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});

test("a conversation is found by what was asked in it, and goes on in its folder", async () => {
  await page.keyboard.press(PALETTE);
  await page.getByTestId("command-palette-input").fill("five cents");
  await expect(row(page, "Fix the total in the cart")).toContainText("Now round every price to five cents");
  await look(page, "past-palette");
  await expectTidy(page, "a past conversation in the palette");
  await row(page, "Fix the total in the cart").click();
  await expect(page.locator(".session-row")).toHaveCount(2);
  await expectScreen(terminal(page), 20_000).toContain("Done, in all three places.");
  await expectScreen(terminal(page)).toMatch(/^❯ ?$/m);
  expect(agents.starts.at(-1)).toMatchObject({ name: "claude", args: ["--resume", expect.any(String)], cwd: shop });

  // Now it is open, and choosing it again leads there instead of opening it twice.
  await page.locator(".session-row").first().click();
  await page.getByTestId("tab-create-dropdown").click();
  await page.getByTestId("open-past").click();
  await expect(row(page, "Why is the login page so slow?")).toBeVisible();
  await expect(row(page, "Fix the total in the cart")).toContainText("Open now");
  await look(page, "past-list");
  await expectTidy(page, "the past conversations");
  await row(page, "Fix the total in the cart").click();
  await expectScreen(terminal(page)).toContain("Done, in all three places.");
  await expect(page.locator(".session-row")).toHaveCount(2);
  expect(agents.starts).toHaveLength(1);
});

test("Enter means the first hit for the words, also before that is there", async () => {
  await page.keyboard.press(PALETTE);
  const input = page.getByTestId("command-palette-input");
  await expect(input).toBeFocused();
  // Nothing has this name, so at first only a question to Tron is there.
  await input.fill("five cents");
  await input.press("Enter");
  await expect(page.locator(".session-row")).toHaveCount(2);
  await expect.poll(() => agents.starts.at(-1)?.cwd, { timeout: 20_000 }).toBe(shop);

  // The list shows the newest ones, and goes on doing that until those with the words are there.
  await page.locator(".session-row").first().click();
  await page.getByTestId("tab-create-dropdown").click();
  await page.getByTestId("open-past").click();
  await expect(page.getByRole("option")).toHaveCount(2);
  const words = page.getByTestId("conversations-input");
  await words.fill("whole list");
  await words.press("Enter");
  await expect(page.getByTestId("past-thread").locator("h3")).toHaveText("Why is the login page so slow?");
  await page.keyboard.press("Escape");
  await words.fill("cart");
  await words.press("Enter");
  await expect(page.getByTestId("past-thread")).toBeHidden();
  await expect(page.locator(".session-row")).toHaveCount(2);
  await expectScreen(terminal(page)).toContain("Done, in all three places.");
  expect(agents.starts).toHaveLength(1);

  // Whoever wants to ask something does not wait for conversations that never come.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("terminal.conversations");
    ipcMain.handle("terminal.conversations", () => new Promise(() => {}));
  });
  await page.keyboard.press(PALETTE);
  await input.fill("how does all of this work");
  await input.press("Enter");
  await expect(page.getByTestId("command-palette")).toBeHidden({ timeout: 8_000 });
  await expect(page.locator(".session-row")).toHaveCount(2);
});

test("on a phone it goes on in the app, and opens with its words", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expect(phone.locator(".xterm-screen").first()).toBeVisible({ timeout: 15_000 });
    await phone.getByRole("button", { name: "Sessions" }).first().tap();
    await phone.getByTestId("tab-create-dropdown").tap();
    await phone.getByTestId("open-past").tap();
    await expect(row(phone, "Why is the login page so slow?")).toBeVisible();
    await look(phone, "past-phone");
    await expectTidy(phone, "the past conversations on a phone");
    await row(phone, "Why is the login page so slow?").tap();
    await expect(phone.locator(".thread-head h3").locator("visible=true")).toHaveText("Why is the login page so slow?", { timeout: 20_000 });
    await expect(page.locator(".session-row")).toHaveCount(2);
    expect(agents.starts).toHaveLength(1);
  });
});

test.describe("what an agent has said", () => {
  const FRANCS = "Prices in Swiss francs";
  const past = (page: Page) => page.getByTestId("past-thread");
  const heading = (page: Page) => past(page).locator(".thread-head h3");
  /** The request with what was found. */
  const found = (page: Page) => past(page).locator(".thread-part").filter({ hasText: "Cash is rounded" }).locator("h3");
  /** The words that are marked, and how far from the top of the sheet the first of them stands. None before the sheet is there. */
  const marked = (page: Page) =>
    page.evaluate(() => {
      const view = document.querySelector(".past .thread-scroll")?.getBoundingClientRect() ?? new DOMRect();
      const all = [...((CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get("found") ?? [])];
      const seen = all.map((range) => ({ text: String(range), top: range.getBoundingClientRect().top - view.top, left: range.getBoundingClientRect().left }))
        .filter(({ top }) => top > 0 && top < view.height).sort((a, b) => a.top - b.top || a.left - b.left);
      return { words: seen.map(({ text }) => text), top: seen[0]?.top, height: view.height };
    });

  test.beforeEach(() => {
    const filler = (i: number) => `Answer ${i}.\n\n${"It goes on with a few more words about shops, so that there is something to scroll through. ".repeat(8)}`;
    const long: Parameters<Agents["keeps"]>[1] = Array.from({ length: 30 }, (_, i) => [`${FRANCS}, question ${i}`, filler(i)]);
    long[15] = ["How do shops there round?", [
      { uses: ["Bash", { command: "npm test", description: "Run the tests" }], got: "41 passed" },
      { ends: "Cash is rounded to **five rappen** in the end.\n\n- Only the total is rounded, not each item\n- Whoever pays by card pays the exact amount\n\nSo `src/cart.ts` needs to know how somebody pays." },
    ]];
    long[8] = ["Where does that stand?", [{ ends: "In [the rules of the bank](https://example.com/coins#small), near the end." }]];
    agents.keeps(shop, long);
  });

  test("is found by any of its words, read where it stands, and gone on with", async () => {
    await page.keyboard.press(PALETTE);
    const input = page.getByTestId("command-palette-input");
    await input.fill("five rappen");
    await expect(row(page, FRANCS)).toHaveCount(0);
    await row(page, "in all past conversations").click();
    const words = page.getByTestId("conversations-input");
    await expect(words).toHaveValue("five rappen");
    await expect(row(page, FRANCS)).toContainText("Cash is rounded to five rappen in the end.");
    await look(page, "past-inside");
    await expectTidy(page, "what was found inside of conversations");

    await words.press("Enter");
    await expect(found(page)).toHaveText("How do shops there round?");
    await expect.poll(() => marked(page)).toMatchObject({ words: ["five rappen"] });
    const { top, height } = await marked(page);
    expect(top).toBeGreaterThan(40);
    expect(top).toBeLessThan(height * 0.6);
    await page.waitForTimeout(1_000);
    await look(page, "past-reading");
    await expectTidy(page, "a past conversation to read");
    // More has come in above and below, and the place has not moved.
    expect(Math.abs((await marked(page)).top - top)).toBeLessThan(3);
    expect(await past(page).locator(".thread-part").count()).toBeGreaterThan(4);
    expect(agents.starts).toHaveLength(0);

    await page.keyboard.press("Escape");
    await expect(words).toBeFocused();
    await expect(words).toHaveValue("five rappen");
    await expect(row(page, FRANCS)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(found(page)).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(past(page)).toBeHidden();
    await expect(page.locator(".session-row")).toHaveCount(2);
    await expectScreen(terminal(page), 20_000).toMatch(/^❯ ?$/m);
    expect(agents.starts.at(-1)).toMatchObject({ name: "claude", args: ["--resume", expect.any(String)], cwd: shop });
  });

  test("can be read from its beginning to its end", async () => {
    await page.getByTestId("tab-create-dropdown").click();
    await page.getByTestId("open-past").click();
    await page.getByTestId("conversations-input").fill("rounded rappen");
    await row(page, FRANCS).click();
    await expect.poll(async () => (await marked(page)).words).toEqual(["rounded", "rappen", "rounded"]);
    const scroller = past(page).locator(".thread-scroll");
    await expect.poll(async () => (await scroller.evaluate((el) => (el.scrollTop = 0)), await heading(page).first().textContent()), { timeout: 20_000 }).toBe(`${FRANCS}, question 0`);
    await expect.poll(async () => (await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight)), await heading(page).last().textContent()), { timeout: 20_000 }).toBe(`${FRANCS}, question 29`);
    await expect(past(page).locator(".thread-part")).toHaveCount(30);
    await page.getByRole("button", { name: "Back to what was found" }).click();
    await page.getByTestId("conversations-input").fill("nobody has said this");
    await expect(page.locator(".palette-none")).toHaveText("Nothing matches “nobody has said this”.");
  });

  test("leads to the files that it names", async () => {
    fs.mkdirSync(path.join(shop, "src"));
    fs.writeFileSync(path.join(shop, "src", "cart.ts"), "export const total = 1;\n");
    await page.keyboard.press(PALETTE);
    await page.getByTestId("command-palette-input").fill("five rappen");
    await look(page, "past-more");
    await row(page, "in all past conversations").click();
    await row(page, FRANCS).click();
    const link = past(page).getByRole("link", { name: "src/cart.ts" });
    await expect(link).toBeVisible();
    await link.click();
    await look(page, "past-file");
    await page.getByRole("menuitem", { name: "Open in Tron" }).or(page.getByRole("menuitem").first()).first().click();
    await expect(past(page)).toBeHidden();
    await expect(page.locator(".workspace-tab[data-active]")).toContainText("export const total");
  });

  test("shows the place also where the words cannot be seen, and starts nothing while a key is held", async () => {
    await page.getByTestId("tab-create-dropdown").click();
    await page.getByTestId("open-past").click();
    await expect(row(page, FRANCS)).toBeVisible();
    await page.getByTestId("conversations-input").fill("example.com/coins");
    await page.keyboard.down("Enter");
    const link = past(page).getByRole("link", { name: "the rules of the bank" });
    await expect(link).toBeInViewport();
    for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.waitForTimeout(500);
    await expect(link).toBeInViewport();
    expect(agents.starts).toHaveLength(0);
  });

  test("on a phone it is read before anything starts", async ({ browser }) => {
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expect(phone.locator(".xterm-screen").first()).toBeVisible({ timeout: 15_000 });
      await phone.getByRole("button", { name: "Sessions" }).first().tap();
      await phone.getByTestId("tab-create-dropdown").tap();
      await phone.getByTestId("open-past").tap();
      await phone.getByTestId("conversations-input").fill("five rappen");
      await expect(row(phone, FRANCS)).toContainText("five rappen");
      await look(phone, "past-inside-phone");
      await row(phone, FRANCS).tap();
      await expect.poll(() => marked(phone)).toMatchObject({ words: ["five rappen"] });
      await phone.waitForTimeout(800);
      await look(phone, "past-reading-phone");
      await expectTidy(phone, "a past conversation to read on a phone");
      expect(agents.starts).toHaveLength(0);
      await past(phone).getByRole("button", { name: "Go on" }).tap();
      await expect(phone.locator(".thread-head h3").locator("visible=true").last()).toHaveText(`${FRANCS}, question 29`, { timeout: 20_000 });
      expect(agents.starts).toHaveLength(1);
    });
  });
});
