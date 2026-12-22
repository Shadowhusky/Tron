import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, launchTron, quitTron, test, VERSION } from "../fixtures/app";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";

const names = (page: Page) => page.locator(".session-open > span").allTextContents();
const inFront = (page: Page) => page.locator(`${sel.session}[aria-current=page]`);

test("a folder that the system hands over opens in a session of its own", async ({ page, electronApp }) => {
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  for (const folder of ["shop", "Two Words"]) fs.mkdirSync(path.join(home, folder), { recursive: true });
  fs.writeFileSync(path.join(home, "shop", "notes.md"), "");
  await expect(page.locator(sel.session)).toHaveCount(1);

  // Dropped on the icon in the Dock, or `open -a Tron`.
  await electronApp.evaluate(({ app }, folder) => void app.emit("open-file", { preventDefault() {} }, folder), path.join(home, "Two Words"));
  await expect(inFront(page)).toHaveText("Two Words");
  await expectScreen(page.locator(".xterm-screen").locator("visible=true")).toMatch(/Two Words.*[❯%$#>]\s*$/);
  await page.keyboard.type("ready");
  await expect(page.locator(`${sel.boxText}:focus`)).toHaveValue("ready");

  // Started once more with a folder, a file, and something that is not there.
  await electronApp.evaluate(({ app }, from) => void app.emit("second-instance", {}, ["tron", "--no-sandbox", "shop/notes.md", "missing"], from), home);
  await expect(inFront(page)).toHaveText("shop");
  expect(await names(page)).toHaveLength(3);
});

test("a folder named at the start opens once the sessions are back", async ({}, info) => { // eslint-disable-line no-empty-pattern
  const profile = info.outputPath("profile");
  const folder = path.join(profile, "home", "shop");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal",
  }));
  const app = await launchTron(profile, {}, [folder]);
  try {
    const page = await app.firstWindow();
    await expect(inFront(page)).toHaveText("shop", { timeout: 15_000 });
    await expectScreen(page.locator(".xterm-screen").locator("visible=true"), 15_000).toMatch(/shop.*[❯%$#>]\s*$/);
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});
