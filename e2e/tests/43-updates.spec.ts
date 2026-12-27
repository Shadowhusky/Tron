import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, launchTron, quitTron, test } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";
import { runsNode } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";
import { expectTidy } from "../helpers/tidy";

// A new version is offered beside the work, and never in its way.

const OWN_NOTES = fs.readFileSync(path.join(import.meta.dirname, "../../build/release-notes.md"), "utf8");
const NOTES = "Read what an agent changed.\n\n## New\n\n- **Changes.** Mark lines and answer.\n- <img src=x onerror=\"window.harmed = true\"> See [the page](https://example.org/new).\n";

/** Stands in for the part that talks to GitHub and to the installer. */
async function pretend(app: ElectronApplication, notes = NOTES) {
  const none = { status: "idle", updateInfo: { version: "9.9.0", releaseNotes: notes }, downloadProgress: null, failed: null, lastError: null };
  await app.evaluate(({ app, BrowserWindow, ipcMain }, { none }) => {
    const asked: string[] = [];
    const now = { asked, told: none, isFree: false };
    Object.assign(globalThis, { now });
    // A finished package looks for new versions by itself, and what it hears has no place here.
    const mute = ({ webContents }: Electron.BrowserWindow) => {
      const send = webContents.send.bind(webContents);
      webContents.send = (channel, ...about) => void ((channel === "updater.status" && about[0] !== now.told) || send(channel, ...about));
    };
    BrowserWindow.getAllWindows().forEach(mute);
    app.on("browser-window-created", (_, win) => mute(win));
    ipcMain.removeHandler("updater.isFree");
    ipcMain.handle("updater.isFree", () => now.isFree);
    ipcMain.removeHandler("updater.getStatus");
    ipcMain.handle("updater.getStatus", () => now.told);
    for (const name of ["checkForUpdates", "downloadUpdate", "quitAndInstall"]) {
      ipcMain.removeHandler(`updater.${name}`);
      ipcMain.handle(`updater.${name}`, () => void asked.push(name));
    }
  }, { none });
  return {
    asked: () => app.evaluate(() => (globalThis as unknown as { now: { asked: string[] } }).now.asked),
    /** Nobody touches the computer. */
    leave: () => app.evaluate(() => void ((globalThis as unknown as { now: { isFree: boolean } }).now.isFree = true)),
    tell: (state: object) =>
      app.evaluate(({ BrowserWindow }, told) => {
        Object.assign((globalThis as unknown as { now: object }).now, { told });
        BrowserWindow.getAllWindows()[0].webContents.send("updater.status", told);
      }, { ...none, ...state }),
  };
}

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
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
  await expectTidy(page, "what is new in the next version");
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

test("a release without notes of its own says where to read them", async ({ page, electronApp }) => {
  const { tell } = await pretend(electronApp, "");
  await tell({ status: "available" });
  await notice(page).getByRole("button", { name: /See what is new/ }).click();
  await expect(dialog(page)).toContainText("Its notes are on GitHub.");
  await expectTidy(page, "a release without notes");
});

test("whoever has skipped versions reads what came in them too", async ({ page, electronApp }) => {
  const { tell } = await pretend(electronApp);
  const notes = "<!-- 99.9.0 -->\nThe newest.\n\n<!-- 99.8.0 -->\n# Tron 99.8\nOne in between.\n\n<!-- 1.2.0 -->\n# Tron 1.2\nLong known.\n";
  await tell({ status: "available", updateInfo: { version: "99.9.0", releaseNotes: notes } });
  await notice(page).getByRole("button", { name: /See what is new/ }).click();
  await expect(dialog(page).locator(".news")).toHaveText(/^The newest\.\s+Tron 99\.8\s+One in between\.\s*$/);
  await expectTidy(page, "what is new in two versions");
  await page.keyboard.press("Escape");
  // The settings have all of it.
  await openSettings(page, "updates");
  await expect(page.getByTestId("update-news")).toHaveText(/^What is new in Tron 99\.9\s*The newest\.\s+Tron 99\.8\s+One in between\.\s+Tron 1\.2\s+Long known\.\s*$/);
});

test("the restart waits for an agent that works, unless somebody does not", async ({ page, electronApp }) => {
  const { asked, tell, leave } = await pretend(electronApp);
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  const works = runsNode(home, `const say = (state) => process.stdout.write("\\x1b]7501;state=" + state + "\\x07" + state + " ");
say("working");
process.stdin.setRawMode(true).on("data", (key) => say(String(key) === "w" ? "working" : "done"));`);
  await typeInTerminal(page, works);
  const spinner = page.locator(".session-row .spinner");
  await expect(spinner).toBeVisible();
  await tell({ status: "downloaded" });
  const press = (name: string) => notice(page).getByRole("button", { name, exact: true }).click();
  await press("Restart");
  await expect(notice(page)).toContainText("Restarts when the agent is done");
  await expect(notice(page).getByRole("button", { name: "Now", exact: true })).toBeVisible();
  await press("Dismiss");
  await expect(notice(page)).toHaveCount(0);

  await openSettings(page, "updates");
  await page.getByTestId("update-step").click();
  await expect(page.getByTestId("update-status")).toHaveText("Tron 9.9 is ready. Restarts when the agent is done.");
  await expect(page.getByTestId("update-step")).toHaveAccessibleName("Restart now");
  await page.keyboard.press("Escape");
  await expect(notice(page)).toContainText("Restarts when the agent is done");
  await page.locator(".xterm-screen:visible").first().click();
  await page.keyboard.press("d");
  await expect(spinner).toHaveCount(0);
  await expect(notice(page)).toContainText("Restarts when you pause");
  await page.waitForTimeout(11_000);
  expect(await asked()).toEqual([]);
  await leave();
  await expect.poll(asked, { timeout: 15_000 }).toEqual(["quitAndInstall"]);

  await page.keyboard.press("w");
  await expect(spinner).toBeVisible();
  await openSettings(page, "updates");
  for (const name of ["Restart to update", "Restart now"]) {
    await expect(page.getByTestId("update-step")).toHaveAccessibleName(name);
    await page.getByTestId("update-step").click();
  }
  await expect.poll(asked).toEqual(["quitAndInstall", "quitAndInstall"]);
});

test("the settings always say what came in this version and in those before it", async ({ page }) => {
  await openSettings(page, "updates");
  const news = page.getByTestId("update-news");
  await expect(news.getByRole("heading", { name: /^What is new in Tron / })).toBeVisible();
  await expect(news.getByRole("heading", { name: /^Tron \d/ })).toHaveText([...OWN_NOTES.matchAll(/^# (.+)$/gm)].map(([, name]) => name));
  await expectTidy(page, "what is new, in the settings");
  await look(page, "updates-news");
});

test("nobody hears of a check that failed on its own, and a check that is asked for says how it went", async ({ page, electronApp }) => {
  const { asked, tell } = await pretend(electronApp);
  await openSettings(page, "updates");
  await tell({ status: "error", updateInfo: null, failed: "checking", lastError: "net::ERR_NAME_NOT_RESOLVED" });
  await expect(page.getByTestId("update-status")).toHaveText("Could not check for updates. Check your connection to the internet.");
  await expect(notice(page)).toHaveCount(0);
  await page.getByTestId("update-step").click();
  await expect.poll(asked).toEqual(["checkForUpdates"]);
  await tell({ status: "checking", updateInfo: null });
  await expect(page.getByTestId("update-status")).toHaveText("Looking for a new version.");
  await expectTidy(page, "looking for a new version");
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
    // They came with this version, so nothing has to be loaded.
    await expect(dialog(page)).toContainText(OWN_NOTES.split("\n").find((line) => /^\w/.test(line))!.trim());
    await expect(dialog(page).getByRole("heading", { name: /^Tron 1\.\d+$/ }).first()).toBeAttached();
    await expectTidy(page, "what is new in this version");
    await look(page, "updates-dialog");
    expect(await asked()).toEqual([]);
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
