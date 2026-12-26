import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** A session without a shell says why, forgets nothing, and leaves all others alone. */

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const state = (page: Page) => page.locator(".workspace-tab[data-active]").getByTestId("pane-state");

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

test.describe("in the app", () => {
  let profile: string;
  let agents: Agents;
  let app: ElectronApplication;
  let page: Page;
  async function open() {
    app = await launchTron(profile, agents.env);
    page = await app.firstWindow();
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 20_000 });
  }
  /** Stands before the part of the app that starts shells: it fails, or never answers for this session. */
  const starts = (how: "fails" | "hangs" | "works", id = "") =>
    app.evaluate(({ ipcMain }, { how, id }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...given: unknown[]) => unknown> })._invokeHandlers;
      const held = globalThis as unknown as { real?: (...given: unknown[]) => unknown };
      held.real ??= handlers.get("terminal.create")!;
      handlers.set("terminal.create", (event, about) => {
        if (how === "fails") throw new Error("forkpty(3) failed.");
        if (how === "hangs" && (about as { reconnectId?: string }).reconnectId === id) return new Promise(() => {});
        return held.real!(event, about);
      });
    }, { how, id });

  test.beforeEach(async () => {
    profile = fs.realpathSync.native(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
    agents = new Agents(path.join(profile, "home"));
    fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark" }));
    await open();
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
  });
  test.afterEach(async () => {
    await quitTron(app);
    removeFolder(profile);
  });

  test("a session waits for its folder when that is away, and goes on there with its agent", async () => {
    const drive = path.join(profile, "Outside disk");
    const shop = path.join(drive, "shop");
    fs.mkdirSync(shop, { recursive: true });
    await page.locator(sel.boxText).fill(`cd "${shop}"`);
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await terminal(page).click();
    await page.keyboard.type("claude");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page), 15_000).toMatch(/^❯ ?$/m);
    await page.keyboard.type("Fix the total");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("I looked into this: Fix the total");
    // Tron notes which conversation the agent has.
    await expect.poll(() => fs.readFileSync(path.join(profile, "comebacks.json"), { encoding: "utf8", flag: "a+" }), { timeout: 20_000 }).toContain("--resume");
    await quitTron(app);

    fs.renameSync(drive, `${drive} away`);
    await open();
    await expect(state(page)).toContainText("The folder “shop” is not there. This session goes on when it is back.");
    await expectScreen(terminal(page)).toContain("I looked into this: Fix the total");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await expectTidy(page, "a session whose folder is away");
    await look(page, "away");
    // What is sent now must not run by itself whenever the folder comes back.
    await page.locator(sel.boxText).fill("echo too late");
    await page.keyboard.press("Enter");
    await expect(state(page)).toHaveAttribute("data-tried");
    await expect(page.locator(sel.boxText)).toHaveValue("echo too late");
    // Another start changes nothing.
    await quitTron(app);
    await open();
    await expect(state(page)).toContainText("The folder “shop” is not there.");

    fs.renameSync(`${drive} away`, drive);
    await expect(state(page)).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => agents.starts.at(-1), { timeout: 20_000 }).toMatchObject({ name: "claude", args: ["--resume", expect.any(String)], cwd: shop });
    await expectScreen(terminal(page), 20_000).toMatch(/^❯ ?$/m);
    await expectScreen(terminal(page)).not.toContain("too late");
    await look(page, "away-back");
  });

  test("whoever does not want to wait goes on in the home folder", async () => {
    const shop = path.join(profile, "shop");
    fs.mkdirSync(shop);
    await page.locator(sel.boxText).fill(`cd "${shop}"`);
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await quitTron(app);
    fs.renameSync(shop, `${shop} away`);
    await open();
    await state(page).getByRole("button", { name: "Use the home folder" }).click();
    await expect(state(page)).toHaveCount(0);
    await expect(page.locator(sel.cwdDisplay)).toHaveText("~");
    await terminal(page).click();
    await page.keyboard.type("echo still $((40 + 2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("still 42");
  });

  test("a shell that does not start says why, and has another try", async () => {
    await starts("fails");
    await page.getByTestId("tab-create").click();
    await expect(page.locator(".session-row")).toHaveCount(2, { timeout: 15_000 });
    await expect(state(page)).toContainText("The shell did not start. This computer has no more terminals to give. Close some, then try again.");
    await expectTidy(page, "a shell that did not start");
    await look(page, "no-shell");
    await starts("works");
    await state(page).getByRole("button", { name: "Try again" }).click();
    await expect(state(page)).toHaveCount(0);
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    await terminal(page).click();
    await page.keyboard.type("echo here $((40 + 2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("here 42");
  });

  test("one shell that takes long holds up nothing but itself", async () => {
    await page.getByTestId("tab-create").click();
    await expect(page.locator(".session-row")).toHaveCount(2);
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    const first = (await page.locator(".session-row .session-open").first().getAttribute("data-testid"))!;
    const slow = await page.evaluate(() => Object.keys(Object.fromEntries((window as unknown as { __layoutSessions: Map<string, unknown> }).__layoutSessions)).at(-1)!);
    await starts("hangs", slow);
    await page.reload();
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
    await expect(state(page)).toContainText("The shell takes long to start.");
    await page.getByTestId(first).click();
    await expect(state(page)).toHaveCount(0);
    await terminal(page).click();
    await page.keyboard.type("echo other $((40 + 2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toContain("other 42");
  });
});

test("a server of its own keeps the folder as well", async ({ browser }) => {
  const server = await TestServer.start();
  const shop = path.join(server.home, "shop");
  try {
    fs.mkdirSync(shop);
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    await page.locator(sel.boxText).fill(`cd "${shop}"`);
    await page.keyboard.press("Enter");
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await server.stop();
    fs.renameSync(shop, `${shop} away`);
    await server.start();
    await page.reload();
    await expect(state(page)).toContainText("The folder “shop” is not there.", { timeout: 20_000 });
    await expectScreen(terminal(page)).toContain("cd ");
    fs.renameSync(`${shop} away`, shop);
    await expect(state(page)).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator(sel.cwdDisplay)).toContainText("shop");
    await terminal(page).click();
    await page.keyboard.type("pwd; echo there $((40 + 2))");
    await page.keyboard.press("Enter");
    await expectScreen(terminal(page)).toMatch(/shop\s[^]*there 42/);
  } finally {
    await server.end();
  }
});
