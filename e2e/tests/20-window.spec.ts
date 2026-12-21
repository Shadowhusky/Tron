import type { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";

const shell = (page: Page, data: string) =>
  page.evaluate((data) => {
    const { tabs, activeTabId } = JSON.parse(localStorage.getItem("tron_layout_v1")!);
    const id = tabs.find((t: { id: string }) => t.id === activeTabId).activeSessionId;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).electron.ipcRenderer.send("terminal.write", { id, data });
  }, data);

const screen = (page: Page) => page.locator(".xterm-rows").first();
const openWindows = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

test("the question before closing waits for as long as it takes", async ({ electronApp, page }) => {
  await page.locator(".xterm-screen").first().click();
  await page.keyboard.type("echo worked");
  await page.keyboard.press("Enter");
  await expect(screen(page)).toContainText("worked");

  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const question = page.getByTestId("close-confirm-modal");
  await expect(question).toBeVisible();
  await page.waitForTimeout(6500);
  expect(await openWindows(electronApp)).toBe(1);
  await expect(question).toBeVisible();

  await page.getByTestId("close-confirm-cancel").click();
  await expect(question).toBeHidden();
  await expect(screen(page)).toContainText("worked");
});

test("shells outlive a page that crashes", async ({ electronApp, page }) => {
  await shell(page, "KEPT=yes\r");
  await page.waitForTimeout(500);

  await electronApp.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    const back = new Promise<void>((done) => webContents.once("did-finish-load", () => done()));
    webContents.forcefullyCrashRenderer();
    return back;
  });
  const seen = async () => {
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`(() => {
        const { tabs, activeTabId } = JSON.parse(localStorage.getItem("tron_layout_v1"));
        const id = tabs.find((t) => t.id === activeTabId).activeSessionId;
        window.electron.ipcRenderer.send("terminal.write", { id, data: "echo still $KEPT\\r" });
      })()`),
    );
    await new Promise((done) => setTimeout(done, 700));
    return electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`document.querySelector(".xterm-rows")?.textContent ?? ""`),
    );
  };
  await expect.poll(seen, { timeout: 20_000 }).toContain("still yes");
});
