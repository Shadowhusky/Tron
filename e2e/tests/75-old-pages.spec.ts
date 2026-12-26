import type { Page, WebSocketRoute } from "@playwright/test";
import { test, expect } from "../fixtures/web";
import { sel } from "../helpers/selectors";

/** Pages that stay open while Tron is updated, and parts of a page that do not arrive. */

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(400), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const box = (page: Page) => page.locator(sel.boxText).locator("visible=true");
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { __mark: boolean }).__mark = true));
const isMarked = (page: Page) => page.evaluate(() => !!(window as unknown as { __mark?: boolean }).__mark);
const putAway = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

test("after an update of Tron an open page loads the new one, but not while somebody is busy with it", async ({ page }) => {
  const server = { program: "" };
  let line: WebSocketRoute | undefined;
  let greeted = 0;
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    line = socket;
    const real = socket.connectToServer();
    socket.onMessage((message) => real.send(message));
    real.onMessage((message) => {
      const isGreeting = String(message).startsWith('{"type":"mode"');
      if (isGreeting) greeted++;
      socket.send(isGreeting && server.program ? JSON.stringify({ ...JSON.parse(String(message)), ...server }) : message);
    });
  });
  await page.reload();
  await expect(box(page)).toBeVisible({ timeout: 15_000 });
  await mark(page);
  await box(page).click();
  await page.keyboard.type("half a thought");

  server.program = "index-ofTheNextVersion";
  await line!.close();
  await expect.poll(() => greeted, { timeout: 15_000 }).toBe(2);
  await page.waitForTimeout(6_000);
  expect(await isMarked(page)).toBe(true);

  await Promise.all([page.waitForEvent("load"), putAway(page)]);
  await expect(box(page)).toHaveValue("half a thought", { timeout: 15_000 });
  expect(await isMarked(page)).toBe(false);

  // Something on the way still gives out the old page. That is no reason to ask for it for ever.
  await mark(page);
  await putAway(page);
  await page.waitForTimeout(6_000);
  expect(await isMarked(page)).toBe(true);
});

test("a part that cannot be loaded says so in its own place, and the rest goes on", async ({ page }) => {
  const parts = /\/assets\/ConnectPage-[^/]+\.js/;
  await page.route(parts, (route) => route.abort("connectionfailed"));
  await page.reload();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await page.locator(sel.connectMachine).click();
  const words = page.getByText("This part of Tron has not arrived.");
  await expect(words).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(sel.tabBar)).toBeVisible();
  await look(page, "part-missing");
  await page.getByRole("alert").filter({ has: words }).getByRole("button", { name: "Close" }).click();
  await expect(words).toBeHidden();
  await expect(box(page)).toBeVisible();

  await page.locator(sel.connectMachine).click();
  await expect(words).toBeVisible({ timeout: 15_000 });
  await page.unroute(parts);
  await page.getByRole("alert").filter({ has: words }).getByRole("button", { name: "Reload" }).click();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await page.locator(sel.connectMachine).click();
  await expect(page.locator(sel.connectPage)).toBeVisible();
});
