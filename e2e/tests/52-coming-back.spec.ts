import { test, expect, type Page, type WebSocketRoute } from "@playwright/test";
import { countOnScreen, expectScreen, firstSession, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { count, FULL_SCREEN, onWindows, runsNode } from "../helpers/shell";

/** Phones throw pages away that nobody looks at, and load them again later. The sessions go on meanwhile. */

let server: TestServer;
test.beforeEach(async () => {
  server = await TestServer.start();
});
test.afterEach(() => server.end());
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const shell = (page: Page) => page.locator(".xterm-screen:visible").first();
const opened = async (page: Page, url: string) => {
  await page.goto(url);
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(shell(page)).toMatch(/\S/);
};
const run = async (page: Page, command: string) => {
  await shell(page).click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
};
const comesBack = async (page: Page, after = 300) => {
  await page.goto("about:blank");
  await page.waitForTimeout(after);
  await page.goto(server.url);
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
};

test("what was printed while the page was away is there", async ({ page }) => {
  await opened(page, await server.invite());
  await run(page, onWindows ? "echo before-$(400+17); sleep 2; echo away-$(500+13)" : "echo before-$((400+17)); sleep 2; echo away-$((500+13))");
  await expectScreen(shell(page)).toContain("before-417");
  await comesBack(page, 3000);
  await expectScreen(shell(page)).toContain("away-513");
  for (const text of ["before-417", "away-513"]) expect(await countOnScreen(shell(page), text), text).toBe(1);
});

test("a program that has the whole screen is there as it was, with its keys and the mouse", async ({ page }) => {
  await opened(page, await server.invite());
  await run(page, "echo first-line");
  await run(page, runsNode(server.home, FULL_SCREEN));
  await expectScreen(shell(page)).toContain("FULL SCREEN");
  await comesBack(page);
  await expectScreen(shell(page)).toMatch(/^FULL SCREEN/);
  await shell(page).click({ position: { x: 100, y: 100 } });
  await expectScreen(shell(page)).toContain('heard "\\u001b[<0;');
  await page.keyboard.press("ArrowUp");
  await expectScreen(shell(page)).toContain('heard "\\u001bOA"');
  await page.keyboard.press("q");
  await expectScreen(shell(page)).toContain("first-line");
  expect(await screenText(shell(page))).not.toContain("FULL SCREEN");
});

test("what a program shows is there also while it is too busy to draw", async ({ page }) => {
  await opened(page, await server.invite());
  await run(page, runsNode(server.home, FULL_SCREEN));
  await expectScreen(shell(page)).toContain("FULL SCREEN");
  await page.keyboard.press("w");
  await expectScreen(shell(page)).toContain('heard "w"');
  await comesBack(page);
  await expectScreen(shell(page), 4000).toMatch(/^FULL SCREEN/);
  await expectScreen(shell(page), 1000).toContain('heard "w"');
});

test("commands can still be gone back to", async ({ page }) => {
  await opened(page, await server.invite());
  await run(page, count(1, 300));
  await expectScreen(shell(page)).toMatch(/^300$/m);
  await comesBack(page);
  await expectScreen(shell(page)).toMatch(/^300$/m);
  await shell(page).hover();
  await page.mouse.wheel(0, -2400);
  await expect(page.locator(".pane-command")).toHaveText(count(1, 300));
});

test("after a gap larger than what anybody keeps, the terminal is drawn anew and nothing is missing", async ({ page }) => {
  const sockets: WebSocketRoute[] = [];
  let away = false;
  await page.routeWebSocket(/\/ws\?v=2/, (ws) => {
    sockets.push(ws);
    if (away) return void ws.close();
    ws.connectToServer();
  });
  await opened(page, await server.invite());
  await run(page, onWindows ? "sleep 2; 1..60000" : "sleep 2; seq 1 60000");
  await expectScreen(shell(page)).toContain("sleep 2");
  await page.waitForTimeout(500);
  away = true;
  for (const socket of sockets) await socket.close();
  await page.waitForTimeout(onWindows ? 15_000 : 4_000);
  away = false;
  await expectScreen(shell(page), 20_000).toMatch(/^60000$/m);
  const id = await firstSession(page);
  const rows = (await page.evaluate((id) => window.__tronScreen!(id, 3000), id)).split("\n");
  expect(rows.join("\n")).not.toContain("is missing here");
  const numbers = rows.filter((row) => /^\d+$/.test(row)).map(Number);
  expect(numbers.length).toBeGreaterThan(2000);
  expect(numbers.every((n, i) => !i || n === numbers[i - 1] + 1)).toBe(true);
});

/** Draws again whenever its size changes, and is busy half of the time. On Windows only a program that reads keys hears of its size. */
const DRAWS = `
process.stdin.setRawMode(true).resume();
let drawn = 0;
const draw = () => process.stdout.write("\\x1b[2J\\x1b[Hdrawn " + ++drawn + " times");
process.stdout.on("resize", draw);
setInterval(() => { for (const end = Date.now() + 150; Date.now() < end; ); }, 300);
draw();`;

test("an older Tron, which keeps no picture, is asked for its history, and a busy program for its screen", async ({ page }) => {
  await page.routeWebSocket(/\/ws\?v=2/, (ws) => {
    const tron = ws.connectToServer();
    ws.onMessage((message) => {
      const { type, id, channel } = JSON.parse(String(message));
      if (type === "invoke" && channel === "terminal.getPicture") ws.send(JSON.stringify({ type: "invoke-response", id, error: "Unknown channel: terminal.getPicture" }));
      else tron.send(message);
    });
  });
  await opened(page, await server.invite());
  await run(page, "echo one-$((400+17))");
  await expectScreen(shell(page)).toContain("one-417");
  await comesBack(page);
  await expectScreen(shell(page)).toContain("one-417");
  expect(await countOnScreen(shell(page), "one-417")).toBe(1);
  await run(page, runsNode(server.home, DRAWS));
  await expectScreen(shell(page)).toContain("drawn 1 times");
  await comesBack(page);
  await expectScreen(shell(page)).toMatch(/^drawn ([2-9]|\d\d) times/);
});
