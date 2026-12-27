import fs from "node:fs";
import path from "node:path";
import type { Page, Request } from "@playwright/test";
import { test, expect } from "../fixtures/web";
import { sel } from "../helpers/selectors";
import { expectScreen } from "../helpers/screen";
import { openSettings } from "../helpers/settings";
import { show } from "../helpers/shell";
import { waitForTerminalOutput } from "../helpers/wait";

test.describe("Web Mode", () => {
  test("app loads without errors", async ({ page }) => {
    // Tab bar should be visible
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 10_000 });

    await expect(page.locator(sel.session).first()).toBeAttached();
  });

  test("a page that arrives without its program asks for it again, and says so", async ({ page }) => {
    let missing = 3;
    const program = /\/assets\/index-[^/]+\.js/;
    await page.route(program, (route) => (missing-- > 0 ? route.abort("connectionfailed") : route.continue()));
    await page.reload();
    await expect(page.getByText("The connection broke off. Trying again.")).toBeVisible();
    if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/start-again.png` });
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".tron-again")).toHaveCount(0);

    // Whoever does not want to wait presses.
    missing = 4;
    await page.reload();
    for (let i = 0; i < 3; i++) await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Try now" }).click()]);
    await expect(page.locator(sel.tabBar)).toBeVisible();
  });

  test("a page whose program takes a while says that it is loading", async ({ page }) => {
    await page.route(/\/assets\/index-[^/]+\.js/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      await route.continue();
    });
    await page.reload({ waitUntil: "commit" });
    const words = page.getByText("Loading Tron");
    await expect(words).toHaveCSS("opacity", "0");
    await expect(words).toHaveCSS("opacity", "1", { timeout: 3_500 });
    await expect(page.getByText("The connection broke off.")).toBeHidden();
    await expect(page.locator(".tron-again:visible")).toHaveCount(0);
    if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/start-slow.png` });
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 20_000 });
    await expect(words).toHaveCount(0);
  });

  test("a page whose program hangs can be loaded again from where it says so", async ({ page }) => {
    let hangs = true;
    await page.route(/\/assets\/index-[^/]+\.js/, (route) => (hangs ? undefined : route.continue()));
    await page.reload({ waitUntil: "commit" });
    const again = page.getByRole("button", { name: "Try again" });
    await expect(again).toBeVisible({ timeout: 13_000 });
    await expect(page.getByText("Loading Tron")).toBeVisible();
    if (process.env.LOOK_OUT) {
      await page.screenshot({ path: `${process.env.LOOK_OUT}/start-hangs.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => document.documentElement.classList.replace("dark", "light"));
      await page.screenshot({ path: `${process.env.LOOK_OUT}/start-hangs-phone.png` });
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    hangs = false;
    await again.click();
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#tron-loader")).toHaveCount(0);
  });

  test("the page is there before its first shell has started", async ({ browser, server }) => {
    const other = await (await browser.newContext()).newPage();
    const waiting: (() => void)[] = [];
    let isLate = true;
    await other.routeWebSocket(/\/ws\?v=2/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => (isLate && String(message).includes('"terminal.create"') ? void waiting.push(() => server.send(message)) : server.send(message)));
    });
    await other.goto(await server.invite("?skip-setup=true"));
    await expect(other.locator(sel.boxText)).toBeVisible({ timeout: 10_000 });
    expect(waiting.length).toBeGreaterThan(0);
    isLate = false;
    waiting.forEach((send) => send());
    await expectScreen(other.locator(".xterm-screen").first(), 15_000).toMatch(/\S/);
    await other.context().close();
  });

  test("a part of the page that does not arrive at once comes a little later", async ({ page }) => {
    let missing = 2;
    await page.route(/\/assets\/ConnectPage-[^/]+\.js/, (route) => (missing-- > 0 ? route.abort("connectionfailed") : route.continue()));
    await page.reload();
    const connect = async () => {
      await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
      await page.locator(sel.connectMachine).click();
    };
    await connect();
    // Older browsers remember for good that it has failed. There a new page helps, and that is one press away.
    const reload = page.getByRole("button", { name: "Reload" });
    await expect(page.locator(sel.connectPage).or(reload)).toBeVisible({ timeout: 10_000 });
    if (await reload.isVisible()) {
      missing = 0;
      await reload.click();
      await connect();
    }
    await expect(page.locator(sel.connectPage)).toBeVisible();
    expect(missing).toBeLessThan(0);
  });

  test("whatever it is that does not arrive the first time, the page starts all the same", async ({ page }) => {
    const files = new Set<string>();
    const note = (request: Request) => void (request.url().includes("/assets/") && files.add(new URL(request.url()).pathname));
    page.on("request", note);
    await page.reload();
    await expect(page.locator(sel.boxText)).toBeVisible();
    page.off("request", note);
    expect([...files].filter((file) => file.endsWith(".woff2")).length).toBeGreaterThan(1);
    const starts = async (file: string) => {
      const other = await page.context().newPage();
      const errors: string[] = [];
      other.on("pageerror", (error) => errors.push(error.message));
      let missing = 1;
      await other.route(`**${file}`, (route) => (missing-- > 0 ? route.abort("connectionfailed") : route.continue()));
      await other.goto(page.url());
      const isThere = await other.locator(sel.boxText).waitFor({ timeout: 20_000 }).then(() => true, () => false);
      await other.close();
      return { file, isThere, errors };
    };
    const left = [...files];
    const seen: Awaited<ReturnType<typeof starts>>[] = [];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let file = left.pop(); file; file = left.pop()) seen.push(await starts(file));
    }));
    expect(seen.filter(({ isThere, errors }) => !isThere || errors.length)).toEqual([]);
  });

  test("letters that do not arrive hold nobody up, and come later", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let isAway = true;
    await page.route(/\.woff2$/, (route) => (isAway ? route.abort("connectionfailed") : route.continue()));
    await page.reload();
    await expect(page.locator(sel.boxText)).toBeVisible();
    await expectScreen(page.locator(".xterm-screen").first(), 15_000).toMatch(/[$%>❯]/);
    const has = (font: string) => page.evaluate((font) => [...document.fonts].some(({ family, status }) => family.includes(font) && status === "loaded"), font);
    expect(await has("Tron Sans")).toBe(false);
    isAway = false;
    await expect.poll(() => has("Tron Sans"), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => page.evaluate(() => [...document.fonts].filter(({ status }) => status === "error").length)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("a terminal whose letters come late has the same columns and rows as one that had them at once", async ({ page, server }) => {
    fs.writeFileSync(path.join(server.home, "ruler"), `${"W".repeat(60)}|\n`);
    const grid = async (page: Page) => {
      await expect(page.locator(sel.boxText)).toBeVisible();
      await page.locator(sel.boxText).fill(show("ruler"));
      await page.locator(sel.boxText).press("Enter");
      // The terminal knows a line a moment before the page has drawn it.
      await expect(page.locator(".xterm-rows > *", { hasText: /^W+\|/ })).toHaveCount(1, { timeout: 15_000 });
      await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe("loaded");
      return () =>
        page.locator(".xterm").first().evaluate((terminal) => {
          const row = [...terminal.querySelectorAll(".xterm-rows > *")].find((row) => /^W+\|/.test(row.textContent!))!;
          const letters = document.createRange();
          letters.selectNodeContents(row);
          const { width, height } = terminal.querySelector(".xterm-screen")!.getBoundingClientRect();
          const { style } = terminal as HTMLElement;
          // Letters that do not fit their cells are drawn one by one. Linux rounds the width of all of them now this way, now that.
          return { width, height, letters: Math.round(letters.getBoundingClientRect().width / 10), pieces: row.childElementCount, spacing: style.getPropertyValue("--letter-spacing"), line: style.getPropertyValue("--letter-line") };
        });
    };
    const known = await (await grid(page))();
    const late = await page.context().newPage();
    let come = () => {};
    const waits = new Promise<void>((resolve) => (come = resolve));
    await late.route(/tron-mono[^/]*\.woff2$/, async (route) => (await waits, route.continue()));
    await late.goto(page.url(), { waitUntil: "commit" });
    await expect(late.locator(sel.boxText)).toBeVisible({ timeout: 20_000 });
    await expectScreen(late.locator(".xterm-screen").first(), 15_000).toMatch(/[$%>❯]/);
    come();
    const measure = await grid(late);
    await expect.poll(measure).toEqual(known);
  });

  test("on a display with other pixels a terminal still fills its room, and no more", async ({ page }) => {
    // The other display is only pretended, and then the browser tells nobody.
    await page.addInitScript(() => {
      const ask = window.matchMedia.bind(window);
      const waiting = new Set<() => void>();
      window.matchMedia = (query) => {
        const list = ask(query);
        if (query.includes("resolution")) Object.assign(list, { addListener: (then: () => void) => waiting.add(then), removeListener: (then: () => void) => waiting.delete(then) });
        return list;
      };
      Object.assign(window, { tellDisplay: () => [...waiting].forEach((then) => then()) });
    });
    await page.reload();
    await expectScreen(page.locator(".xterm-screen").first(), 15_000).toMatch(/[$%>❯]/);
    const left = () => page.locator(".xterm-screen").first().evaluate((screen) => screen.closest(".xterm")!.parentElement!.getBoundingClientRect().right - screen.getBoundingClientRect().right);
    const display = await page.context().newCDPSession(page);
    const { width, height } = page.viewportSize()!;
    const before = await left();
    for (const deviceScaleFactor of [3, 1]) {
      await display.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
      await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(deviceScaleFactor);
      await page.evaluate(() => (window as unknown as { tellDisplay(): void }).tellDisplay());
      expect(Math.abs((await left()) - before), `with ${deviceScaleFactor}`).toBeLessThan(8);
    }
  });

  test("no console errors about readSessions or writeSessions", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    // Navigate fresh to catch startup errors
    await page.goto(page.url());
    await page.waitForSelector(sel.tabBar, { timeout: 15_000 });

    // Wait for any async errors to surface
    await page.waitForTimeout(2_000);

    const sessionErrors = errors.filter(
      (e) => e.includes("readSessions") || e.includes("writeSessions")
    );
    expect(sessionErrors).toHaveLength(0);
  });

  test("the box is there", async ({ page }) => {
    const box = page.locator(sel.box);
    await expect(box.locator("visible=true").first()).toBeVisible({ timeout: 10_000 });
  });

  test("plus starts another session", async ({ page }) => {
    const sessions = page.locator(sel.session);
    const before = await sessions.count();
    await page.locator(sel.tabCreate).click();
    await expect(sessions).toHaveCount(before + 1);
  });

  test("settings tab opens", async ({ page }) => {
    await page.locator(sel.tabSettings).click();
    await page.waitForTimeout(1_000);

    await expect(page.locator(sel.settingsPane)).toBeVisible({ timeout: 5_000 });
  });

  test("two tabs of one browser share their settings and what was typed, and neither undoes what the other did", async ({ page }) => {
    const other = await page.context().newPage();
    await other.goto(page.url());
    await openSettings(page, "appearance");
    await openSettings(other, "agent");
    await page.locator(sel.themeButton("light")).click();
    await expect(other.locator("html")).toHaveClass(/light/);

    const names = (tab: Page) => tab.getByTestId("toggle-aiTabTitles");
    await names(other).click();
    await expect(names(other)).toHaveAttribute("aria-checked", "false");
    await openSettings(page, "agent");
    await expect(names(page)).toHaveAttribute("aria-checked", "false");
    for (const tab of [page, other]) {
      await tab.reload();
      await openSettings(tab, "agent");
      await expect(names(tab)).toHaveAttribute("aria-checked", "false");
      await expect(tab.locator("html")).toHaveClass(/light/);
    }

    /** At the prompt, for what somebody types while something runs is no command. */
    const runIn = async (tab: Page, command: string) => {
      await tab.locator(sel.boxText).first().fill(command);
      await expect(tab.locator(sel.key).first()).toHaveText("Run", { timeout: 15_000 });
      await tab.keyboard.press("Enter");
    };
    for (const [n, tab] of [page, other].entries()) {
      await tab.locator(sel.settingsBack).click();
      await runIn(tab, `echo tab ${n}`);
      await expectScreen(tab.locator(".xterm-screen").first(), 15_000).toContain(`tab ${n}`);
    }
    const typed = () => page.evaluate(() => JSON.parse(localStorage.getItem("tron_global_history") ?? "[]").slice(-2));
    await expect.poll(typed).toEqual(["echo tab 0", "echo tab 1"]);
    // Once more, now that both have something of their own to write.
    await runIn(page, "echo again");
    await expect.poll(typed).toEqual(["echo tab 1", "echo again"]);
  });

  test("terminal displays shell prompt", async ({ page }) => {
    await page.waitForSelector(".xterm-screen", { timeout: 10_000 });
    // $ for bash, % for zsh, > for fish, ❯ for Tron's own
    await expectScreen(page.locator(".xterm-screen").first(), 15_000).toMatch(/[$%>❯]/);
  });

  test("terminal executes commands and shows output", async ({ page }) => {
    // Wait for terminal to be ready
    await page.waitForSelector(".xterm-screen", { timeout: 10_000 });
    await page.waitForTimeout(1_000); // Let shell initialize

    // Type a simple command in the box 
    const textarea = page.locator(sel.boxText).first();
    await expect(textarea).toBeVisible({ timeout: 5_000 });
    await textarea.fill("echo TRON_WEB_TEST_OK");
    await textarea.press("Enter");

    // Wait for the command output to appear in terminal
    await waitForTerminalOutput(page, "TRON_WEB_TEST_OK", 15_000);
  });

  test("the icons that prompts print are there, and what follows them stays in its column", async ({ page, server }) => {
    // A browser without a graphics processor draws with letters of the page. A folder, Node, a file and a round end.
    fs.writeFileSync(path.join(server.home, "icons"), "a\uf07bb\ue718c\udb80\ude19d\ue0b4 Z\na b c d  Z\n");
    await page.locator(sel.boxText).fill(show("icons"));
    await page.locator(sel.boxText).press("Enter");
    const symbols = () => page.evaluate(() => [...document.fonts].find((font) => font.unicodeRange.includes("F0001"))?.status);
    await expect.poll(symbols, { timeout: 15_000 }).toBe("loaded");
    const columns = () =>
      page.locator(".xterm-rows").first().evaluate((rows) =>
        [...rows.children].filter((row) => /^a.b.+Z\s*$/.test(row.textContent!)).map((row) => {
          const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
          for (let text = texts.nextNode(); text; text = texts.nextNode()) {
            const at = text.textContent!.indexOf("Z");
            if (at < 0) continue;
            const range = document.createRange();
            range.setStart(text, at);
            range.setEnd(text, at + 1);
            return Math.round(range.getBoundingClientRect().left);
          }
        }),
      );
    await expect.poll(async () => new Set(await columns()).size).toBe(1);
    expect(await columns()).toHaveLength(2);
  });

  test("loading time is acceptable", async ({ page }) => {
    // Measure time from navigation to tab-bar visible
    const startTime = Date.now();
    await page.goto(page.url());
    await page.waitForSelector(sel.tabBar, { timeout: 30_000 });
    const loadTime = Date.now() - startTime;

    console.log(`[Web Mode] App load time: ${loadTime}ms`);

    // Loading should complete within 10 seconds
    expect(loadTime).toBeLessThan(10_000);

    // Wait for terminal to be interactive
    const termStartTime = Date.now();
    await page.waitForSelector(".xterm-screen", { timeout: 15_000 });
    await expectScreen(page.locator(".xterm-screen").first(), 15_000).toMatch(/[$%>❯]/);
    const termReadyTime = Date.now() - termStartTime;

    console.log(`[Web Mode] Terminal ready time (after tab-bar): ${termReadyTime}ms`);
    console.log(`[Web Mode] Total time to interactive: ${loadTime + termReadyTime}ms`);

    // Terminal should be ready within 10 seconds of tab-bar appearing
    expect(termReadyTime).toBeLessThan(10_000);
  });
});
