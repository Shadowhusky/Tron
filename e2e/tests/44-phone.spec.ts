import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { openPhone } from "../helpers/phone";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { asks, stream } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

// How much of a phone is left for the terminal, at its lower edge and above a keyboard.

let server: TestServer;
test.beforeAll(async () => {
  server = await TestServer.start();
});
test.afterAll(() => server.end());
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const shown = (page: Page, selector: string) => page.locator(`${selector}:visible`).first();
const boxOf = async (page: Page, selector: string) => (await shown(page, selector).boundingBox())!;

/** With the strip that iOS keeps for the line at the bottom, unless a bar of the browser is there. */
const PHONES = {
  "an iPhone Duo held sideways": { width: 871, height: 547, strip: 34, keyboard: 300 },
  "an iPhone Duo held upright": { width: 669, height: 790, strip: 34, keyboard: 330 },
  "a folded iPhone Duo": { width: 382, height: 580, keyboard: 290 },
  "a phone from its home screen": { width: 390, height: 844, strip: 34, keyboard: 336 },
  "the smallest phone": { width: 320, height: 568, keyboard: 253 },
};

for (const [name, { keyboard: keys, ...screen }] of Object.entries(PHONES)) {
  test(`${name} gives its room to the terminal`, async ({ browser }, info) => {
    test.setTimeout(90_000);
    const { page, context, keyboard } = await openPhone(browser, screen);
    await page.goto(await server.invite("?skip-setup=true"));
    const terminal = shown(page, ".xterm-screen");
    await expect(terminal).toBeVisible({ timeout: 15_000 });
    const text = shown(page, sel.boxText);
    await text.fill(stream("row", 60));
    await shown(page, sel.key).click();
    await expectScreen(terminal, 15_000).toMatch(/^row_60\s*$/m);

    // The box keeps clear of the line at the bottom, and no more than that.
    const strip = screen.strip ?? 0;
    const below = async () => {
      const { y, height } = await boxOf(page, sel.box);
      return screen.height - y - height;
    };
    await expect.poll(below).toBeGreaterThanOrEqual(strip ? 18 : 8);
    expect(await below()).toBeLessThanOrEqual(strip ? 23 : 12);
    await expectTidy(page, name);

    const rows = (await screenText(terminal)).split("\n").length;
    await text.click();
    await keyboard(keys);
    const left = screen.height - keys;
    /** From the lower edge of the head, or of the window when it is gone, to the box. */
    const room = async () => {
      const [head, box] = [await boxOf(page, ".pane-head"), await boxOf(page, sel.box)];
      return box.y - Math.max(0, head.y + head.height);
    };
    await expect.poll(async () => (await room()) / left).toBeGreaterThan(left < 360 ? 0.62 : 0.5);
    await expectTidy(page, `${name}, with its keyboard`);
    const box = await boxOf(page, sel.box);
    expect(left - box.y - box.height).toBeLessThanOrEqual(12);
    // The newest line is right above the box, and the terminal has the size it had.
    const last = async () => {
      const [{ y, height }, rowsNow] = [await boxOf(page, ".xterm-screen"), (await screenText(terminal)).split("\n")];
      return y + (height * (rowsNow.findLastIndex((row) => row.trim()) + 1)) / rowsNow.length;
    };
    expect((await screenText(terminal)).split("\n")).toHaveLength(rows);
    await expect.poll(async () => Math.round(box.y - (await last()))).toBeGreaterThanOrEqual(0);
    expect(box.y - (await last())).toBeLessThan(40);

    // A long text scrolls before it covers everything.
    await text.fill(Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n"));
    await expectTidy(page, `${name}, with a long text`);
    expect(await room()).toBeGreaterThan(100);
    await text.fill("");

    // A program has the keyboard now, and needs the keys that a phone does not have.
    await text.fill(asks(info.outputDir, "Go on? [Y/n] ", "\r"));
    await shown(page, sel.key).click();
    await expectScreen(terminal).toContain("Go on? [Y/n]");
    await terminal.tap();
    const missing = page.getByTestId("terminal-keys").locator("visible=true").getByRole("button");
    await expect(missing).toHaveCount(8);
    await expectTidy(page, `${name}, with a program that has its keyboard`);
    for (const { width } of await missing.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()))) expect(width).toBeGreaterThanOrEqual(screen.width < 360 ? 28 : 34);
    await page.keyboard.press("Enter");

    await keyboard(0);
    await expect.poll(below).toBeLessThanOrEqual(strip ? 23 : 12);
    await expect.poll(async () => (await boxOf(page, ".pane-head")).y).toBeGreaterThanOrEqual(0);
    await context.close();
  });
}

test("a phone that names a wrong height still shows the app", async ({ browser }) => {
  const { page, context, keyboard } = await openPhone(browser, { width: 382, height: 580 });
  await page.goto(await server.invite("?skip-setup=true"));
  await expect(shown(page, ".xterm-screen")).toBeVisible({ timeout: 15_000 });
  const height = async () => (await boxOf(page, ".app")).height;
  const text = shown(page, sel.boxText);

  // An iPhone Duo that is folded or unfolded says less than nothing.
  await text.click();
  await keyboard(33_554_432);
  await expect.poll(height).toBe(580);
  // Safari goes on naming the height above a keyboard that is gone.
  await keyboard(290);
  await expect.poll(height).toBe(290);
  await text.blur();
  await expect.poll(height).toBe(580);
  await context.close();
});
