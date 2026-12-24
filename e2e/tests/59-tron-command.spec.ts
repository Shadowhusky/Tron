import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { openSettings } from "../helpers/settings";
import { onWindows, removeFolder } from "../helpers/shell";

/** An agent in a terminal opens others beside it with the `tron` command, once somebody has said yes. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal",
  }));
  agents = new Agents(path.join(profile, "home"));
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(screen(), 15_000).toMatch(/\S/);
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});

const screen = () => page.locator(".xterm-screen:visible").first();
const names = () => page.locator(".session-open");
const question = (on = page) => on.getByTestId("approval");
async function answer(how: "allow" | "always" | "deny", on = page) {
  await expect(question(on)).toBeVisible();
  // A press that comes before anybody can have read it does not count.
  await on.waitForTimeout(600);
  await on.getByTestId(`approval-${how}`).click();
}

async function type(line: string) {
  await screen().click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}
/** What the agent's tool gives back for this command, once it has ended. */
async function used(command: string, meanwhile?: () => Promise<void>) {
  const before = agents.used.length;
  await type(`!${command}`);
  await meanwhile?.();
  await expect.poll(() => agents.used.length, { timeout: 30_000 }).toBeGreaterThan(before);
  const { out, err, code } = agents.used.at(-1)!;
  return { out, err, code };
}
async function agentOpen() {
  await type("claude");
  await expectScreen(screen()).toMatch(/^❯ ?$/m);
  await type("fix the login");
  await expectScreen(screen()).toContain("I looked into this");
}
const waits = onWindows ? "Start-Sleep 60" : "sleep 60";

test("it asks, runs the command below its own session, and reads, waits for and ends it", async () => {
  await agentOpen();
  const { out, code } = await used(`tron run --name server "echo ready-$((40+2)); ${waits}"`, async () => {
    await expect(question()).toContainText("Let Claude Code run this in a terminal of its own?");
    await expect(page.locator(".session-row").first()).toContainText("Needs you");
    await answer("allow");
  });
  expect([out, code]).toEqual(["Terminal 1 runs it. Read it with: tron read 1", 0]);
  await expect(names()).toHaveText(["fix the login", "server"]);
  // Nobody was taken away.
  await expectScreen(screen()).toContain("Claude Code v2");
  await expect(page.locator(".session-row").nth(1)).toHaveAttribute("data-pane", "true");

  expect((await used("tron wait server --until ready-42")).out).toMatch(/^ready-42$[\s\S]*\[running for \d+ s\]$/m);
  expect((await used("tron list")).out).toMatch(/^1 {2}server {2}\[running for \d+ s\]$/);
  // It may always end what it has started.
  expect(await used("tron press 1 ctrl+c")).toMatchObject({ out: "", code: 0 });
  expect((await used("tron wait 1")).out).toMatch(/\[ended with code \d+ after \d+ s\]$/);
  expect(await used("tron close 1")).toMatchObject({ out: "", code: 0 });
  await expect(names()).toHaveText(["fix the login"]);
  expect(await used("tron read 1")).toMatchObject({ err: "Terminal 1 is closed. None is open.", code: 1 });
});

test("the answer of a command comes back with its code, and always is only asked once", async () => {
  await agentOpen();
  const first = await used(`tron run --wait "echo one; ${onWindows ? "cmd /c exit 3" : "sh -c 'exit 3'"}"`, () => answer("always"));
  expect(first).toMatchObject({ out: expect.stringMatching(/^one\s+\[ended with code 3 after \d+ s\]$/), code: 3 });
  expect(await used('tron run --wait "echo two"')).toMatchObject({ out: expect.stringMatching(/^two\s+\[ended with code 0 after \d+ s\]$/), code: 0 });
  await expect(question()).toHaveCount(0);
  // What can do harm is asked each time.
  const refused = await used('tron run "rm -rf build"', async () => {
    await expect(question()).toContainText("rm -rf build");
    await expect(page.getByTestId("approval-always")).toHaveCount(0);
    await answer("deny");
  });
  expect(refused).toMatchObject({ err: expect.stringContaining("Somebody said no to that in Tron. Do not try it another way, ask them."), code: 1 });
  await expect(names()).toHaveCount(3);
});

test("it reaches nothing but what it has opened itself", async () => {
  await type("echo my-secret");
  await page.getByTestId("tab-create").click();
  await expect(names()).toHaveCount(2);
  await expectScreen(screen()).not.toContain("my-secret");
  await agentOpen();
  const mine = await names().first().textContent();
  for (const which of ["1", mine, "2"]) expect(await used(`tron read "${which}"`)).toMatchObject({ err: `There is no terminal "${which}" that was opened from here. None is open.`, code: 1 });
  expect((await used("tron list")).out).toBe("No terminal is open from here.");
});

test("somebody who types it is not asked, and sees a file beside the terminal", async () => {
  await type("tron help");
  await expectScreen(screen()).toContain("tron opens terminals beside this one");
  fs.writeFileSync(path.join(agents.home, "notes.txt"), Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n"));
  await type("tron open notes.txt:42");
  await expect(page.locator(".cm-content")).toContainText("line 42");
  await expect(question()).toHaveCount(0);
  await type("tron open nothing.txt");
  await expectScreen(screen()).toContain("There is no file nothing.txt in ");
  await type("tron run --beside echo beside-$((40+2))");
  // Windows does not tell who has typed it.
  if (onWindows) {
    await expect(question()).toContainText("Run this in a terminal of its own?");
    await answer("allow");
  }
  await expect(names()).toHaveCount(3);
  await expect(page.locator(".xterm-screen:visible")).toHaveCount(2);
  await expect.poll(async () => (await Promise.all((await page.locator(".xterm-screen:visible").all()).map(screenText))).join("\n")).toContain("beside-42");
  await expect(names()).toHaveText(["home", "echo beside-42", "notes.txt"]);
});

test("agents learn the command only while somebody wants that", async () => {
  const skill = path.join(agents.home, ".agents/skills/tron/SKILL.md");
  await openSettings(page, "agent");
  const toggle = page.getByTestId("toggle-agentSkill");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(fs.existsSync(skill)).toBe(false);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => fs.existsSync(skill) && fs.readFileSync(skill, "utf8")).toContain("tron run --wait");
  if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/settings.png` });
  await toggle.click();
  await expect.poll(() => fs.existsSync(skill)).toBe(false);
});

test("a phone that shows the session is asked too, and the first answer counts", async ({ browser }) => {
  await agentOpen();
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.locator(".session-row[data-elsewhere] .session-open").tap({ timeout: 15_000 });
    await expectScreen(phone.locator(".xterm-screen:visible").first(), 15_000).toContain("Claude Code v2");
    const ran = await used('tron run --wait "echo from-$((40+2))"', async () => {
      await expect(question()).toBeVisible();
      await expect(question(phone)).toContainText("Let Claude Code run this in a terminal of its own?");
      if (process.env.LOOK_OUT) await phone.screenshot({ path: `${process.env.LOOK_OUT}/phone.png` });
      await answer("allow", phone);
      await expect(question()).toHaveCount(0);
    });
    expect(ran).toMatchObject({ out: expect.stringMatching(/^from-42$/m), code: 0 });
    await expect(names()).toHaveCount(2);

    // What was asked while the phone was away is there when it comes back, and what was answered is not.
    await used("tron press 1 enter", async () => {
      await expect(question(phone)).toContainText("press enter in");
      await phone.reload();
      await expect(question(phone)).toContainText("press enter in", { timeout: 15_000 });
      await answer("deny");
      await expect(question(phone)).toHaveCount(0);
    });
    await phone.context().close();
  });
});
