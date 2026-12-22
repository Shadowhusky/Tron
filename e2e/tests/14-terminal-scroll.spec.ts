import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { expectScreen, firstSession } from "../helpers/screen";
import { count, stream } from "../helpers/shell";

/** Write a command to the PTY and press Enter */
async function ptyWrite(page: Page, sid: string, cmd: string) {
  await page.evaluate(({ sid, cmd }) => {
    (window as any).electron.ipcRenderer.send("terminal.write", { id: sid, data: cmd + "\r" });
  }, { sid, cmd });
}

/** On a line of its own, so not in the command that prints it. */
const waitForRows = (page: Page, text: string, timeout = 60_000) =>
  expectScreen(page.locator(".xterm-screen").first(), timeout).toMatch(new RegExp(`^${text}\\s*$`, "m"));

const linesUp = (page: Page, sid: string) =>
  page.evaluate((sid) => {
    const at = window.__tronScroll?.(sid);
    return at ? at.bottom - at.top : 0;
  }, sid);

/** How often in `durationMs` the terminal showed the top of its scrollback while it had more than a few lines. */
async function monitorScrollJumps(page: Page, sid: string, durationMs: number) {
  return page.evaluate(({ sid, durationMs }) => new Promise<number>((resolve) => {
    let jumps = 0;
    const timer = setInterval(() => {
      const at = window.__tronScroll?.(sid);
      if (at && at.bottom > 5 && at.top === 0) jumps++;
    }, 50);
    setTimeout(() => {
      clearInterval(timer);
      resolve(jumps);
    }, durationMs);
  }), { sid, durationMs });
}

test.describe("Terminal scroll stability", () => {
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (d) => d.dismiss().catch(() => {}));
    await expect(page.locator(".xterm-screen")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(2000);
  });

  test("no scroll-to-top with 10k lines of history + streaming", async ({ page }) => {
    const sid = await firstSession(page);

    // Fill terminal with 10,000 lines of scrollback
    await ptyWrite(page, sid, count(1, 10_000));
    await waitForRows(page, "10000");
    await page.waitForTimeout(500);

    // Stream 2000 lines at high speed (no sleep — as fast as possible)
    await ptyWrite(page, sid, stream("stream", 2000));
    await waitForRows(page, "stream_\\d+", 15_000);

    const jumpCount = await monitorScrollJumps(page, sid, 5000);
    expect(jumpCount, `Jumped to top ${jumpCount} times with 10k history`).toBeLessThan(3);
  });

  test("no scroll-to-top with 10k lines + slow streaming in small viewport", async ({ page }) => {
    const sid = await firstSession(page);

    await page.setViewportSize({ width: 400, height: 350 });
    await page.waitForTimeout(500);

    // Fill 10k lines
    await ptyWrite(page, sid, count(1, 10_000));
    await waitForRows(page, "10000");
    await page.waitForTimeout(500);

    // Slow stream — triggers more ResizeObserver cycles per line
    await ptyWrite(page, sid, stream("sm", 1000, 10));
    await waitForRows(page, "sm_\\d+", 15_000);

    const jumpCount = await monitorScrollJumps(page, sid, 8000);
    expect(jumpCount, `Small viewport: ${jumpCount} jumps with 10k history`).toBeLessThan(3);
  });

  test("no scroll-to-top with 10k lines + resize during fast output", async ({ page }) => {
    const sid = await firstSession(page);

    // Fill 10k lines
    await ptyWrite(page, sid, count(1, 10_000));
    await waitForRows(page, "10000");
    await page.waitForTimeout(500);

    // Stream with small delay so output overlaps with resize events
    await ptyWrite(page, sid, stream("rz", 2000, 5));
    await waitForRows(page, "rz_\\d+", 15_000);

    // Aggressive resizing while output streams
    const watching = monitorScrollJumps(page, sid, 4500);
    for (let i = 0; i < 8; i++) {
      await page.setViewportSize({
        width: 500 + (i % 3 === 0 ? 300 : i % 3 === 1 ? -150 : 100),
        height: 400 + (i % 2 === 0 ? 200 : -100),
      });
      await page.waitForTimeout(500);
    }
    const jumpCount = await watching;

    expect(jumpCount, `Resize + 10k history: ${jumpCount} jumps`).toBeLessThan(3);
  });

  test("no scroll-to-top with 50k lines of history + burst output", async ({ page }) => {
    const sid = await firstSession(page);

    // Fill 50,000 lines — really stress the scrollback
    await ptyWrite(page, sid, count(1, 50_000));
    await waitForRows(page, "50000");
    await page.waitForTimeout(1000);

    // Burst output — 5000 lines as fast as possible
    await ptyWrite(page, sid, count(50_001, 55_000));
    await waitForRows(page, "55000", 30_000);

    // Then slow stream to keep output going while we monitor
    await ptyWrite(page, sid, stream("burst", 500, 20));
    await waitForRows(page, "burst_\\d+", 15_000);

    const jumpCount = await monitorScrollJumps(page, sid, 6000);
    expect(jumpCount, `50k history burst: ${jumpCount} jumps`).toBeLessThan(3);
  });

  test("no scroll-to-top when user scrolled up during streaming", async ({ page }) => {
    const sid = await firstSession(page);

    // Fill 10k lines
    await ptyWrite(page, sid, count(1, 10_000));
    await waitForRows(page, "10000");
    await page.waitForTimeout(500);

    // Start slow stream so output is ongoing
    await ptyWrite(page, sid, stream("up", 2000, 10));
    await waitForRows(page, "up_\\d+", 15_000);

    // The person scrolls up to read while output streams
    await page.locator(".xterm-screen").first().hover();
    // Each of them is one notch, however far it goes.
    for (let i = 0; i < 25; i++) await page.mouse.wheel(0, -120);
    await expect.poll(() => linesUp(page, sid), { message: "the wheel scrolled up" }).toBeGreaterThan(50);

    const jumpCount = await monitorScrollJumps(page, sid, 6000);
    expect(jumpCount, `Scrolled-up: ${jumpCount} jumps to top`).toBeLessThan(3);
    expect(await linesUp(page, sid), "it stayed where the person was reading").toBeGreaterThan(50);
  });

  test("no scroll-to-top in tiny container simulating mobile keyboard", async ({ page }) => {
    const sid = await firstSession(page);

    // Fill 10k lines at normal size
    await ptyWrite(page, sid, count(1, 10_000));
    await waitForRows(page, "10000");
    await page.waitForTimeout(500);

    // Shrink viewport to simulate mobile keyboard open (very small terminal)
    await page.setViewportSize({ width: 375, height: 200 });
    await page.waitForTimeout(500);

    // Stream output while container is tiny
    await ptyWrite(page, sid, stream("tiny", 1000, 10));
    await waitForRows(page, "tiny_\\d+", 15_000);

    const jumpCount = await monitorScrollJumps(page, sid, 6000);
    expect(jumpCount, `Tiny viewport (keyboard): ${jumpCount} jumps`).toBeLessThan(3);
  });
});
