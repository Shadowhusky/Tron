import { expect, test, type Page } from "@playwright/test";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { stream } from "../helpers/shell";

// A browser without a graphics processor draws terminals with the DOM, so every drawing can be seen.
let server: TestServer;
test.beforeAll(async () => {
  server = await TestServer.start();
});
test.afterAll(() => server.end());
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const pane = (page: Page, id: string) => page.locator(`[data-pane-session="${id}"]`);
const last = (text: string) => Number(/line_(\d+)\s*$/.exec(text)?.[1]);

/** How often the rows of a session change on the page within a second. */
const drawings = (page: Page, id: string) =>
  pane(page, id).locator(".xterm-rows").evaluate(
    (rows) =>
      new Promise<number>((done) => {
        let changes = 0;
        const watching = new MutationObserver((records) => (changes += records.length));
        watching.observe(rows, { childList: true, subtree: true, characterData: true, attributes: true });
        setTimeout(() => (watching.disconnect(), done(changes)), 1000);
      }),
  );

test("a session out of sight draws nothing, keeps its size, and is up to date in its first frame", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto(await server.invite("?skip-setup=true"));
  const first = (await page.locator("[data-pane-session]").first().getAttribute("data-pane-session"))!;
  const screen = pane(page, first).locator(".xterm-screen");
  await expectScreen(screen, 15_000).toMatch(/[❯%$#>]\s*$/);
  await page.locator(sel.boxText).first().fill(stream("line", 120, 50));
  await page.keyboard.press("Enter");
  await expectScreen(screen).toMatch(/line_\d+/);
  expect(await drawings(page, first)).toBeGreaterThan(5);

  await page.getByRole("button", { name: "New session" }).first().click();
  await expect(page.locator("[data-pane-session]")).toHaveCount(2);
  await expect(pane(page, first)).not.toBeVisible();
  await page.waitForTimeout(300);
  const before = last(await screenText(screen));
  expect(await drawings(page, first)).toBe(0);
  expect(last(await screenText(screen))).toBeGreaterThan(before);

  // The shell still learns how wide it is, or everything would jump on the way back.
  const columns = () => page.evaluate((id) => window.__tronScreen!(id).split("\n").length, first);
  const rows = await columns();
  await page.setViewportSize({ width: 1200, height: 500 });
  await expect.poll(columns).toBeLessThan(rows);

  // Its last line came while nobody looked.
  await expect.poll(async () => last(await screenText(screen).then((text) => text.trim().split("\n").slice(0, -1).join("\n"))), { timeout: 20_000 }).toBe(120);
  const shown = await page.evaluate(
    (id) =>
      new Promise<{ drawn: string; meant: string }>((done) => {
        document.querySelector<HTMLElement>(".session-open")!.click();
        requestAnimationFrame(() => {
          const rows = document.querySelector(`[data-pane-session="${id}"] .xterm-rows`)!;
          const plain = (lines: string[]) => lines.map((line) => line.trimEnd()).join("\n").trimEnd();
          done({ drawn: plain([...rows.children].map((row) => row.textContent!)), meant: plain(window.__tronScreen!(id).split("\n")) });
        });
      }),
    first,
  );
  expect(shown.drawn).toContain("line_120");
  expect(shown.drawn).toBe(shown.meant);
  await page.locator(sel.boxText).locator("visible=true").fill(stream("more", 200, 50));
  await page.keyboard.press("Enter");
  await expectScreen(screen).toMatch(/more_\d+/);
  expect(await drawings(page, first)).toBeGreaterThan(5);
});
