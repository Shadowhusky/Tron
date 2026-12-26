import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, launchTron, quitTron, test, VERSION } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { programsAt, removeFolder } from "../helpers/shell";

const PROMPT = /[❯%$#>]\s*$/;
const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true").first();
const box = (page: Page) => page.locator(sel.boxText).locator("visible=true").first();
const names = (page: Page) => page.locator(".session-name").allTextContents();
const inFront = (page: Page) => page.locator(`${sel.session}[aria-current=page]`);

async function run(page: Page, line: string) {
  await expectScreen(screen(page), 20_000).toMatch(PROMPT);
  await box(page).fill(line);
  await box(page).press("Enter");
}

async function rename(page: Page, name: string) {
  await inFront(page).first().dblclick();
  await expect(page.locator(".session-rename")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  if (name) await page.keyboard.type(name);
  else await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
}

/** The panes on screen: where they begin and how wide they are. */
const panes = (page: Page) =>
  page.locator(".workspace-tab[data-active] [data-pane-session]").evaluateAll((all) =>
    all.map((el) => el.getBoundingClientRect()).map(({ left, width }) => [Math.round(left), Math.round(width)]).sort((a, b) => a[0] - b[0]),
  );

test("a session is called after its folder, until somebody gives it a name, and again when that is taken away", async ({ page, electronApp }) => {
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  fs.mkdirSync(path.join(home, "work", "api"), { recursive: true });
  await run(page, "cd ~/work/api");
  await expect.poll(() => names(page)).toEqual(["api"]);

  await rename(page, "Backend");
  await expect.poll(() => names(page)).toEqual(["Backend"]);
  await expect(page.locator(".pane-name")).toContainText("Backend");
  await page.keyboard.type("on");
  await expect(box(page)).toHaveValue("on");
  await box(page).fill("");
  await run(page, "cd ..");
  await expect.poll(() => names(page)).toEqual(["Backend"]);

  await inFront(page).dblclick();
  await page.keyboard.type("Something else");
  await page.keyboard.press("Escape");
  await expect.poll(() => names(page)).toEqual(["Backend"]);

  await rename(page, "");
  await expect.poll(() => names(page)).toEqual(["work"]);
  // Looking at a name does not fix it.
  await inFront(page).dblclick();
  await page.keyboard.press("Enter");
  await run(page, "cd api");
  await expect.poll(() => names(page)).toEqual(["api"]);
});

test("sessions go where they are dragged or moved", async ({ page }) => {
  for (const name of ["One", "Two", "Three"]) {
    if (name !== "One") await page.keyboard.press(keyOf("newTab"));
    await expect(page.locator(sel.session)).toHaveCount(["One", "Two", "Three"].indexOf(name) + 1);
    await rename(page, name);
  }
  await expect.poll(() => names(page)).toEqual(["One", "Two", "Three"]);

  const row = (n: number) => page.locator(".session-row").nth(n);
  const [from, to] = [(await row(0).boundingBox())!, (await row(2).boundingBox())!];
  const x = from.x + 60;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + to.y - from.y + 8, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => names(page)).toEqual(["Two", "Three", "One"]);
  // Dragging is not a press.
  await expect(inFront(page)).toHaveText("Three");

  await row(2).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(() => names(page)).toEqual(["Two", "One", "Three"]);
});

test("after a crash everything is there as well", async ({}, info) => { // eslint-disable-line no-empty-pattern
  const profile = info.outputPath("profile");
  fs.mkdirSync(path.join(profile, "home", "work"), { recursive: true });
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal",
  }));
  let app: ElectronApplication = await launchTron(profile);
  try {
    let page = await app.firstWindow();
    await expectScreen(screen(page), 20_000).toMatch(PROMPT);
    // What a page keeps for itself is on the disk by then, and what comes later is not.
    await page.waitForTimeout(7_000);
    await page.keyboard.press(keyOf("newTab"));
    await expect(page.locator(sel.session)).toHaveCount(2);
    await run(page, "cd ~/work; echo remember-$((40+2))");
    await expectScreen(screen(page)).toMatch(/^remember-42$/m);
    await box(page).fill("half a request");
    await page.waitForTimeout(3_000);
    const before = await names(page);
    // On Windows the process that a test knows is only the shell that has started it.
    await app.evaluate(() => process.kill(process.pid, "SIGKILL")).catch(() => {});
    // What belonged to it notices that a moment later, and until then it counts as open.
    await expect.poll(() => programsAt(profile), { timeout: 20_000 }).toBe("");

    app = await launchTron(profile);
    page = await app.firstWindow();
    await expect(page.locator(".session-name")).toHaveText(before, { timeout: 20_000 });
    await expect(inFront(page)).toHaveText("work");
    const shown = () => page.locator(".workspace-tab[data-active] [data-pane-session]").evaluate((el: HTMLElement) => window.__tronScreen!(el.dataset.paneSession!, 200));
    await expect.poll(shown).toMatch(/^remember-42\s*$/m);
    await expect(box(page)).toHaveValue("half a request");
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

test("after a restart everything is where it was", async ({}, info) => { // eslint-disable-line no-empty-pattern
  test.setTimeout(150_000);
  const profile = info.outputPath("profile");
  fs.mkdirSync(path.join(profile, "home", "work"), { recursive: true });
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal",
  }));
  let app: ElectronApplication = await launchTron(profile);
  try {
    let page = await app.firstWindow();
    await run(page, "cd ~/work");
    await rename(page, "Left and right");
    await page.keyboard.press(keyOf("splitHorizontal"));
    await expect.poll(async () => (await panes(page)).length).toBe(2);
    const divider = (await page.locator(".workspace-tab[data-active] .divider[data-divider=x]").first().boundingBox())!;
    await page.mouse.move(divider.x + divider.width / 2, divider.y + 200);
    await page.mouse.down();
    await page.mouse.move(divider.x - 120, divider.y + 200, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const split = await panes(page);
    expect(split[1][1] - split[0][1]).toBeGreaterThan(150);

    await page.keyboard.press(keyOf("newTab"));
    await expect(page.locator(sel.session)).toHaveCount(3);
    await run(page, "cd ~/work; echo remember-$((40+2))");
    await expectScreen(screen(page)).toMatch(/^remember-42$/m);
    await box(page).fill("half a request");
    await page.waitForTimeout(1500);
    const before = await names(page);
    await quitTron(app);

    app = await launchTron(profile);
    page = await app.firstWindow();
    await expectScreen(screen(page), 20_000).toMatch(PROMPT);
    // On Windows the console clears the screen as the shell starts, and what was there is one scroll up.
    const shown = () => page.locator(".workspace-tab[data-active] [data-pane-session]").evaluate((el: HTMLElement) => window.__tronScreen!(el.dataset.paneSession!, 200));
    await expect.poll(shown).toMatch(/^remember-42\s*$/m);
    await expect.poll(() => names(page)).toEqual(before);
    await expect(inFront(page)).toHaveText(before.at(-1)!);
    await expect(box(page)).toHaveValue("half a request");
    await expect(box(page)).toBeFocused();
    await box(page).fill("");
    await run(page, "echo again-$((40+3))");
    await expectScreen(screen(page)).toMatch(/^again-43$/m);
    expect((await screenText(screen(page))).replace(/\n/g, "")).toMatch(/work.*echo again/);

    await page.locator(sel.session, { hasText: "Left and right" }).click();
    await expect.poll(() => panes(page)).toEqual(split);
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});
