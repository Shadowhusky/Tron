import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { openPhone } from "../helpers/phone";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { count, runsNode } from "../helpers/shell";

// A terminal under a finger moves like every other list on a phone.

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

let server: TestServer;
test.beforeAll(async () => {
  server = await TestServer.start();
});
test.afterAll(() => server.end());

const shell = (page: Page) => page.locator(".xterm-screen:visible").first();
const run = async (page: Page, line: string) =>
  page.evaluate(([id, data]) => window.electron!.ipcRenderer.send("terminal.write", { id, data }), [await firstSession(page), `${line}\r`]);
const top = async (page: Page) => page.evaluate((id) => window.__tronScroll!(id)!.top, await firstSession(page));

/** Moves a finger from one height to another, evenly. It can rest before it leaves. */
async function swipe(page: Page, from: number, to: number, ms: number, rests = 0) {
  const finger = await page.context().newCDPSession(page);
  const steps = Math.ceil(ms / 8);
  const start = Date.now();
  const at = (i: number) => (start + (i * ms) / steps) / 1000;
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y: number | null, timestamp: number) =>
    finger.send("Input.dispatchTouchEvent", { type, touchPoints: y === null ? [] : [{ x: 200, y }], timestamp });
  await touch("touchStart", from, at(0));
  for (let i = 1; i <= steps; i++) await touch("touchMove", from + ((to - from) * i) / steps, at(i));
  await touch("touchEnd", null, at(steps) + rests / 1000);
}

async function opened(browser: Parameters<typeof openPhone>[0]) {
  const { page, context } = await openPhone(browser, { width: 390, height: 844 });
  await page.goto(await server.invite());
  await expectScreen(shell(page)).toMatch(/\S/);
  const { height } = (await shell(page).boundingBox())!;
  const rows = await page.evaluate(async (id) => window.__tronScreen!(id)!.split("\n").length, await firstSession(page));
  return { page, context, line: height / rows };
}

test("lines follow the finger, a flick goes on by itself, and a touch stops it", async ({ browser }) => {
  const { page, context, line } = await opened(browser);
  await run(page, count(1, 900));
  await expectScreen(shell(page)).toMatch(/^900\s*$/m);
  const end = await top(page);

  await swipe(page, 200, 200 + 20.5 * line, 400, 200);
  await expect.poll(() => top(page)).toBe(end - 20);
  await page.waitForTimeout(300);
  expect(await top(page)).toBe(end - 20);

  await swipe(page, 200, 400, 80);
  const left = end - 20 - Math.trunc(200 / line);
  await expect.poll(() => top(page)).toBeLessThan(left - 15);
  await swipe(page, 300, 300, 8);
  const stopped = await top(page);
  await page.waitForTimeout(400);
  expect(await top(page)).toBe(stopped);
  // It did not ask for the keyboard either.
  await expect(page.locator(".xterm-helper-textarea").first()).not.toBeFocused();

  // At the end there is no way further.
  await swipe(page, 600, 100, 90);
  await expect.poll(() => top(page)).toBe(end);
  await context.close();
});

test("a tap leaves neither the scrollbar nor the line under a link behind", async ({ browser }) => {
  const { page, context, line } = await opened(browser);
  await run(page, `${count(1, 900)}; echo https://example.org/docs`);
  await expectScreen(shell(page)).toMatch(/^https:/m);
  const bar = page.locator(".xterm:visible .scrollbar.vertical");
  await swipe(page, 300, 340, 100);
  await expect(bar).toHaveClass(/(?:^| )visible/);
  await swipe(page, 600, 100, 90);
  const rows = (await screenText(shell(page))).split("\n");
  const { x, y } = (await shell(page).boundingBox())!;
  await page.touchscreen.tap(x + 40, y + (rows.findIndex((row) => row.startsWith("https:")) + 0.5) * line);
  await expect(page.getByRole("menu", { name: "Link" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveClass(/invisible/);
  await expect(page.locator(".link-marks")).toHaveCount(0);
  await context.close();
});

test("the keys of the row are what the program asked for, and what they bring back is not glued to the next command", async ({ browser }) => {
  const { page, context } = await opened(browser);
  const key = (name: string) => page.getByTestId("terminal-keys").locator("visible=true").getByRole("button", { name });
  await run(page, runsNode(server.home, whole("\\x1b[?1h")));
  await expectScreen(shell(page)).toContain("WHOLE SCREEN");
  await key("Down").tap();
  await expectScreen(shell(page)).toContain('heard "\\u001bOB"');
  await run(page, "q");
  await expectScreen(shell(page)).not.toContain("WHOLE SCREEN");

  await run(page, "echo first-$((40+2))");
  await expectScreen(shell(page)).toMatch(/^first-42\s*$/m);
  await shell(page).tap();
  await key("Up").tap();
  await expectScreen(shell(page)).toMatch(/echo first-\$\(\(40\+2\)\)\s*$/);
  const text = page.locator(sel.boxText).locator("visible=true").first();
  await text.fill("echo second-$((40+2))");
  await text.press("Enter");
  await expectScreen(shell(page)).toMatch(/^second-42\s*$/m);
  expect((await screenText(shell(page))).match(/^first-42/gm)).toHaveLength(1);
  await context.close();
});

/** Has the whole screen, and shows the last thing it heard. */
const whole = (mouse: string) => `
process.stdin.setRawMode(true).on("data", (data) => {
  if (!String(data).startsWith("q")) return process.stdout.write("\\x1b[5;1Hheard " + JSON.stringify(String(data)) + "\\x1b[K");
  process.stdout.write("${mouse.replaceAll("h", "l")}\\x1b[?1049l");
  process.exit();
});
process.stdout.write("\\x1b[?1049h${mouse}\\x1b[2J\\x1b[HWHOLE SCREEN ${mouse.length}");`;

test("a program that has the whole screen scrolls itself: by the wheel if it asked for the mouse, and otherwise by the arrow keys", async ({ browser }) => {
  const { page, context, line } = await opened(browser);
  for (const [mouse, down, up] of [["\\x1b[?1000h\\x1b[?1006h", '"\\u001b[<65;', '"\\u001b[<64;'], ["", '"\\u001b[B', '"\\u001b[A']]) {
    await run(page, runsNode(server.home, whole(mouse)));
    await expectScreen(shell(page)).toContain(`WHOLE SCREEN ${mouse.length}`);
    await swipe(page, 400, 400 - 3.5 * line, 200, 200);
    await expectScreen(shell(page)).toContain(`heard ${down}`);
    await swipe(page, 400, 400 + 3.5 * line, 200, 200);
    await expectScreen(shell(page)).toContain(`heard ${up}`);
    await run(page, "q");
    await expectScreen(shell(page)).not.toContain("WHOLE SCREEN");
  }
  await context.close();
});
