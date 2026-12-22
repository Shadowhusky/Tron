import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, launchTron, quitTron, test } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";

// A new version is offered beside the work, and never in its way.

const NOTES = "Read what an agent changed.\n\n## New\n\n- **Changes.** Mark lines and answer.\n- <img src=x onerror=\"window.harmed = true\"> See [the page](https://example.org/new).\n";

/** Stands in for the part that talks to GitHub and to the installer. */
async function pretend(app: ElectronApplication, notes = NOTES) {
  const none = { status: "idle", updateInfo: { version: "9.9.0", releaseNotes: notes }, downloadProgress: null, failed: null, lastError: null };
  await app.evaluate(({ ipcMain }, { notes, none }) => {
    const asked: string[] = [];
    const now = { asked, told: none };
    Object.assign(globalThis, { now });
    ipcMain.removeHandler("updater.getStatus");
    ipcMain.handle("updater.getStatus", () => now.told);
    for (const name of ["checkForUpdates", "downloadUpdate", "quitAndInstall", "notes"]) {
      ipcMain.removeHandler(`updater.${name}`);
      ipcMain.handle(`updater.${name}`, () => {
        asked.push(name);
        return name === "notes" ? notes : undefined;
      });
    }
  }, { notes, none });
  return {
    asked: () => app.evaluate(() => (globalThis as unknown as { now: { asked: string[] } }).now.asked),
    tell: (state: object) =>
      app.evaluate(({ BrowserWindow }, told) => {
        Object.assign((globalThis as unknown as { now: object }).now, { told });
        BrowserWindow.getAllWindows()[0].webContents.send("updater.status", told);
      }, { ...none, ...state }),
  };
}

const box = (page: Page) => page.locator(sel.boxText);
const notice = (page: Page) => page.locator(".notice");
const dialog = (page: Page) => page.getByTestId("update-dialog");

test("a new version is offered, downloaded and installed without getting in the way", async ({ page, electronApp }) => {
  const { asked, tell } = await pretend(electronApp);
  await box(page).click();
  await page.keyboard.type("echo hel");
  await expect(notice(page)).toHaveCount(0);
  await tell({ status: "available" });
  await expect(notice(page)).toContainText("Tron 9.9 is out");
  await page.keyboard.type("lo");
  await expect(box(page)).toHaveValue("echo hello");

  await notice(page).getByRole("button", { name: /See what is new/ }).click();
  await expect(dialog(page).getByRole("heading", { name: "What is new in Tron 9.9" })).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "New", exact: true })).toBeVisible();
  await expect(dialog(page).getByRole("listitem")).toHaveCount(2);
  await expect(dialog(page).locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => "harmed" in window)).toBe(false);
  await dialog(page).getByRole("button", { name: "Later" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(box(page)).toBeFocused();

  await notice(page).getByRole("button", { name: "Download" }).click();
  await expect.poll(asked).toEqual(["downloadUpdate"]);
  await tell({ status: "downloading", downloadProgress: { percent: 43.2, bytesPerSecond: 1e6, transferred: 54e6, total: 125829120 } });
  await expect(notice(page)).toContainText("Downloading Tron 9.9");
  await expect(notice(page)).toContainText("43% of 120 MB");
  await box(page).click();
  await page.keyboard.press("Enter");
  await expect(box(page)).toHaveValue("");

  await tell({ status: "error", failed: "downloading", lastError: "net::ERR_INTERNET_DISCONNECTED" });
  await expect(notice(page)).toContainText("The download stopped");
  await expect(notice(page)).toContainText("Check your connection to the internet.");
  await notice(page).getByRole("button", { name: "Try again" }).click();
  await expect.poll(asked).toEqual(["downloadUpdate", "downloadUpdate"]);

  await tell({ status: "downloaded" });
  await expect(notice(page)).toContainText("Tron 9.9 is ready");
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);

  // What was put off waits in the settings.
  await openSettings(page, "updates");
  await expect(page.getByTestId("update-step")).toHaveAccessibleName("Restart to update");
  await page.getByTestId("update-step").click();
  await expect.poll(asked).toEqual(["downloadUpdate", "downloadUpdate", "quitAndInstall"]);
  await tell({ status: "installing" });
  await expect(page.getByRole("dialog")).toContainText("Tron restarts by itself.");
});

test("nobody hears of a check that failed on its own, and a check that is asked for says how it went", async ({ page, electronApp }) => {
  const { asked, tell } = await pretend(electronApp);
  await openSettings(page, "updates");
  await tell({ status: "error", updateInfo: null, failed: "checking", lastError: "net::ERR_NAME_NOT_RESOLVED" });
  await expect(page.getByTestId("update-status")).toHaveText("Could not check for updates. Check your connection to the internet.");
  await expect(notice(page)).toHaveCount(0);
  await page.getByTestId("update-step").click();
  await expect.poll(asked).toEqual(["checkForUpdates"]);
  await tell({ status: "not-available", updateInfo: null });
  await expect(page.getByTestId("update-status")).toHaveText("This is the newest version.");
});

test("after an update Tron offers once to show what is new", async ({}, info) => { // eslint-disable-line no-empty-pattern
  const profile = info.outputPath("profile");
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, theme: "dark", viewMode: "terminal", lastVersion: "1.12.2",
  }));
  const app = await launchTron(profile);
  try {
    const { asked } = await pretend(app);
    const page = await app.firstWindow();
    const version = (await app.evaluate(({ app }) => app.getVersion())).replace(/^(\d+\.\d+)\.0$/, "$1");
    await expect(notice(page)).toContainText(`This is Tron ${version}`, { timeout: 15_000 });
    await notice(page).getByRole("button", { name: /See what is new/ }).click();
    await expect(dialog(page).getByRole("heading", { name: `What is new in Tron ${version}` })).toBeVisible();
    await expect(dialog(page)).toContainText("Read what an agent changed.");
    expect(await asked()).toEqual(["notes"]);
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);

    await page.reload();
    await page.waitForSelector(sel.boxText);
    await page.waitForTimeout(1500);
    await expect(notice(page)).toHaveCount(0);
  } finally {
    await quitTron(app);
  }
});
