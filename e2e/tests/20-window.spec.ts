import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, launchTron, quitTron, test, VERSION } from "../fixtures/app";
import { expectScreen, firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { FULL_SCREEN, onWindows, print, removeFolder, runsNode, setVariable } from "../helpers/shell";

const shell = async (page: Page, data: string) =>
  page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ([id, data]) => (window as any).electron.ipcRenderer.send("terminal.write", { id, data }),
    [await firstSession(page), data],
  );

const screen = (page: Page) => expectScreen(page.locator(".xterm-screen").first());
const openWindows = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

test("the question before closing waits for as long as it takes", async ({ electronApp, page }) => {
  await page.locator(".xterm-screen").first().click();
  await page.keyboard.type("echo worked");
  await page.keyboard.press("Enter");
  await screen(page).toContain("worked");

  // On a Mac only quitting ends anything.
  await electronApp.evaluate(({ app, BrowserWindow }) => (process.platform === "darwin" ? app.quit() : BrowserWindow.getAllWindows()[0].close()));
  const question = page.getByTestId("close-confirm-modal");
  await expect(question).toBeVisible();
  await page.waitForTimeout(6500);
  expect(await openWindows(electronApp)).toBe(1);
  await expect(question).toBeVisible();

  await page.getByTestId("close-confirm-cancel").click();
  await expect(question).toBeHidden();
  await screen(page).toContain("worked");
});

test("on a Mac a closed window ends nothing, and the Dock brings it back", async ({ electronApp, page }) => {
  test.skip(process.platform !== "darwin", "Elsewhere the program ends with its window.");
  // Nothing of it may show up on the screen of whoever is at the computer.
  await electronApp.evaluate(({ BrowserWindow }) => {
    process.argv = process.argv.filter((word) => word !== "--hidden");
    const [win] = BrowserWindow.getAllWindows();
    const did = ((globalThis as { did?: string[] }).did = [] as string[]);
    let isSeen = true;
    Object.assign(win, { show: () => (did.push("show"), (isSeen = true)), hide: () => (did.push("hide"), (isSeen = false)), focus: () => {}, isVisible: () => isSeen });
  });
  const did = () => electronApp.evaluate(() => (globalThis as { did?: string[] }).did!.splice(0));
  const close = () => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const choose = (label: string) => electronApp.evaluate(({ Menu }, label) => Menu.getApplicationMenu()!.items.flatMap(({ submenu }) => submenu?.items ?? []).find((item) => item.label === label)!.click(), label);
  const sessions = page.locator(sel.session);

  await page.locator(".xterm-screen").first().click();
  await page.keyboard.type("for i in $(seq 1 200); do echo tick $i; sleep 0.2; done");
  await page.keyboard.press("Enter");
  await screen(page).toContain("tick 3");
  await close();
  await expect(page.getByTestId("window-stays")).toContainText("⌘Q quits");
  if (process.env.LOOK_OUT) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${process.env.LOOK_OUT}/window-stays.png` });
  }
  expect(await did()).toEqual([]);
  await page.getByTestId("window-put-away").click();
  await expect.poll(did).toEqual(["hide"]);
  expect(await openWindows(electronApp)).toBe(1);
  await screen(page).toContain("tick 20");

  // ⌘W would close a session that nobody sees. ⌘T brings the window along.
  await choose("Close Pane");
  await page.waitForTimeout(500);
  await expect(sessions).toHaveCount(1);
  expect(await did()).toEqual([]);
  await choose("New Session");
  await expect(sessions).toHaveCount(2);
  expect(await did()).toEqual(["show"]);

  // From then on it is only closed.
  await close();
  await expect.poll(did).toEqual(["hide"]);
  await expect(page.getByTestId("window-stays")).toHaveCount(0);
  await electronApp.evaluate(({ app }) => void app.emit("activate", {}, false));
  await expect.poll(did).toEqual(["show"]);

  // Quitting asks, and nobody would see that question in a window that is away.
  await close();
  await expect.poll(did).toEqual(["hide"]);
  await electronApp.evaluate(({ app }) => app.quit());
  await expect(page.getByTestId("close-confirm-modal")).toBeVisible();
  expect(await did()).toEqual(["show"]);
  await page.getByTestId("close-confirm-cancel").click();
  await expect(sessions).toHaveCount(2);
});

test("a window that fills the screen leaves that before it goes", async () => {
  test.skip(process.platform !== "darwin" || !process.env.CI, "It needs a window on the screen, which would get in the way of whoever sits there.");
  const profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION }));
  const app = await launchTron(profile, {}, [], true);
  try {
    const page = await app.firstWindow();
    await expect(page.locator(".xterm-screen").first()).toBeVisible();
    await page.evaluate(() => localStorage.setItem("tron_stays_told", "true"));
    const state = () => app.evaluate(({ BrowserWindow }) => [BrowserWindow.getAllWindows()[0].isVisible(), BrowserWindow.getAllWindows()[0].isFullScreen()]);
    await app.evaluate(({ BrowserWindow }) => new Promise<void>((done) => {
      const [win] = BrowserWindow.getAllWindows();
      win.once("enter-full-screen", () => done());
      win.setFullScreen(true);
    }));
    expect(await state()).toEqual([true, true]);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(state).toEqual([false, false]);
    await app.evaluate(({ app }) => void app.emit("activate", {}, false));
    await expect.poll(state).toEqual([true, false]);
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

test("shells outlive a page that crashes", async ({ electronApp, page }) => {
  await shell(page, `${setVariable("KEPT", "yes")}\r`);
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
        // It is still starting, or being loaded once more.
        const { tabs = [], activeTabId } = JSON.parse(localStorage.getItem("tron_layout_v1") ?? "{}");
        const id = tabs.find((t) => t.id === activeTabId)?.activeSessionId;
        if (id) window.electron?.ipcRenderer.send("terminal.write", { id, data: 'echo "still $KEPT"\\r' });
      })()`),
    );
    await new Promise((done) => setTimeout(done, 700));
    return electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`(() => {
        const id = document.querySelector("[data-pane-session]")?.dataset.paneSession;
        return (id && window.__tronScreen?.(id)) || "";
      })()`),
    );
  };
  await expect.poll(seen, { timeout: 20_000 }).toContain("still yes");
});

test("a page that is loaded again shows a program with the whole screen as it was, also while that is busy", async ({ page }) => {
  await shell(page, `${runsNode(test.info().outputPath(), FULL_SCREEN)}\r`);
  await screen(page).toContain("FULL SCREEN");
  await shell(page, "w");
  await screen(page).toContain('heard "w"');
  await page.reload();
  await screen(page).toMatch(/^FULL SCREEN/);
  await screen(page).toContain('heard "w"');
});

test("after a restart a session shows what it showed, in its colours, and one prompt below", async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tron-again-"));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tron-folder-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, theme: "dark", webServer: { enabled: false }, lastVersion: VERSION }));
  fs.writeFileSync(path.join(folder, "colours.txt"), `\x1b[1;38;2;215;119;87mbold-and-orange\x1b[0m \x1b[4;32mgreen\x1b[0m ${"long ".repeat(60)}end`);
  const colours = "\x1b[0;1;38;2;215;119;87mbold-and-orange\x1b[m \x1b[0;4;32mgreen\x1b[m long";
  const pictureOf = async (page: Page) =>
    (await page.evaluate(async (sessionId) => window.electron!.ipcRenderer.invoke("terminal.getPicture", { sessionId }), await firstSession(page))) as { text: string; cols: number };
  let app = await launchTron(profile);
  try {
    let page = await app.firstWindow();
    await screen(page).toMatch(/\S/);
    await shell(page, `cd "${folder}"\r`);
    await shell(page, `${print("colours.txt")}\r`);
    await screen(page).toContain("bold-and-orange");
    await expect.poll(async () => (await pictureOf(page)).text).toContain(colours);
    // A program that has the whole screen when Tron ends does not come back. What is below it does.
    await shell(page, `${runsNode(folder, FULL_SCREEN)}\r`);
    await screen(page).toContain("FULL SCREEN");
    await quitTron(app);

    app = await launchTron(profile);
    page = await app.firstWindow();
    // On Windows the console clears the screen as the shell starts, and what was there is one scroll up.
    const id = await firstSession(page);
    await expect.poll(() => page.evaluate((id) => window.__tronScreen!(id, 200), id)).toMatch(/bold-and-orange green (?:long ?\n?)+/);
    await expect.poll(async () => (await pictureOf(page)).text).toContain(colours);
    const { text } = await pictureOf(page);
    expect(text).not.toContain("FULL SCREEN");
    expect(text).not.toContain("?1000h");
    await shell(page, "echo works-$((40+2))\r");
    await screen(page).toContain("works-42");
    if (!process.env.SHELL?.endsWith("zsh")) return;
    // Nobody has typed behind the last prompt, so there is only the new one.
    await screen(page).toMatch(/^works-42\n[^\n]*❯\s*$/m);
    await quitTron(app);
    app = await launchTron(profile);
    page = await app.firstWindow();
    await screen(page).toMatch(/^works-42\n[^\n]*❯\s*$/m);
    await page.waitForTimeout(500);
    await screen(page).toMatch(/^works-42\n[^\n]*❯\s*$/m);
  } finally {
    await quitTron(app);
    await removeFolder(profile);
    await removeFolder(folder);
  }
});

test("what a session printed is still there after everything has ended at once", async () => {
  // As when a computer shuts down: shells and all parts of Tron stop in any order, and nobody asks anything.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tron-end-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, theme: "dark", webServer: { enabled: false }, lastVersion: VERSION }));
  const app = await launchTron(profile);
  const page = await app.firstWindow();
  await screen(page).toMatch(/[❯%$#>]\s*$/);
  await shell(page, "echo kept-$((40+2))\r");
  await screen(page).toContain("kept-42");
  const [history, layout] = ["terminal-history", "tron.sessions.json"].map((name) => path.join(profile, name));
  const left = () => (fs.existsSync(history) ? fs.readdirSync(history).map((name) => fs.readFileSync(path.join(history, name), "utf8")).join() : "");
  // It is written every two seconds, and a busy disk can take its time.
  await expect.poll(left, { timeout: 20_000 }).toContain("kept-42");
  await page.waitForTimeout(500);
  const parts = await app.evaluate(({ app }) => app.getAppMetrics().map(({ pid }) => pid));
  const ended = new Promise((done) => app.process().once("exit", done));
  for (const pid of parts.reverse()) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // It went with another one.
    }
  }
  await ended;
  // For a failure on a machine that nobody can look at.
  console.log("Left:", left().includes("kept-42"));
  if (fs.existsSync(layout)) console.log("Sessions:", fs.readFileSync(layout, "utf8").match(/"activeSessionId":"[^"]+"/g));

  const again = await launchTron(profile);
  try {
    const back = await again.firstWindow();
    await screen(back).toMatch(/[❯%$#>]\s*$/);
    // On Windows the console clears the screen as the shell starts, and what was there is one scroll up.
    const id = await firstSession(back);
    await expect.poll(() => back.evaluate((id) => window.__tronScreen!(id, 200), id)).toContain("kept-42");
  } finally {
    await quitTron(again);
    await removeFolder(profile);
  }
});

test("a computer that shuts down does not wait for an answer from Tron", async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tron-end-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, theme: "dark", webServer: { enabled: false }, lastVersion: VERSION }));
  const ends = {
    // Windows knows no signals.
    ...(!onWindows && { signal: (app: ElectronApplication) => void app.process().kill("SIGTERM") }),
    system: (app: ElectronApplication) =>
      app.evaluate(({ app, powerMonitor }) => {
        powerMonitor.emit("shutdown");
        setTimeout(() => app.quit(), 50);
      }),
  };
  for (const [name, end] of Object.entries(ends)) {
    const app = await launchTron(profile);
    const page = await app.firstWindow();
    await screen(page).toMatch(/[❯%$#>]\s*$/);
    // Tron asks before it closes over a session that was used.
    await page.locator(sel.boxText).fill(`echo ended-by-${name}`);
    await page.keyboard.press("Enter");
    await screen(page).toMatch(new RegExp(`^ended-by-${name}$`, "m"));
    const tron = app.process();
    await end(app);
    await expect.poll(() => tron.exitCode !== null || tron.signalCode !== null, { message: name, timeout: 15_000 }).toBe(true);
  }
  await removeFolder(profile);
});

test("Tron goes on when whoever started it is gone and nobody hears what it prints", async ({ electronApp, page }) => {
  await screen(page).toMatch(/[❯%$#>]\s*$/);
  const { stdout, stderr } = electronApp.process();
  stdout!.destroy();
  stderr!.destroy();
  // The second line comes when the first has failed.
  for (const line of ["one", "two"]) {
    await electronApp.evaluate((_, line) => console.error(line), line);
    await page.waitForTimeout(300);
  }
  await shell(page, "echo goes-$((40+2))\r");
  await screen(page).toContain("goes-42");
  const log = path.join(await electronApp.evaluate(({ app }) => app.getPath("userData")), "logs", "trouble.log");
  expect(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "").not.toContain("EPIPE");
});

test("when the shells' own process ends, the window stays and a new shell starts", async ({ electronApp, page }) => {
  await shell(page, "echo first-shell\r");
  await screen(page).toContain("first-shell");
  const host = () =>
    electronApp.evaluate(({ app }) => app.getAppMetrics().find((metric) => metric.name === "Tron shells")?.pid ?? 0);
  const pid = await host();
  expect(pid).toBeGreaterThan(0);

  process.kill(pid, "SIGKILL");
  await screen(page).toContain("[Process exited]");
  await expect(page.getByText("The shell has ended.")).toBeVisible();
  expect(await openWindows(electronApp)).toBe(1);

  await page.getByRole("button", { name: "Start it again" }).click();
  await expect(page.getByText("The shell has ended.")).toBeHidden();
  await shell(page, "echo second-shell\r");
  await screen(page).toContain("second-shell");
  expect(await host()).not.toBe(pid);

  // What is sent starts the next one by itself, and is not lost.
  await shell(page, "exit\r");
  await expect(page.getByText("The shell has ended.")).toBeVisible();
  await page.locator(sel.boxText).fill("echo third-$((40+2))");
  await page.locator(sel.boxText).press("Enter");
  await screen(page).toContain("third-42");
  await expect(page.getByText("The shell has ended.")).toBeHidden();
  await expect(page.locator(sel.boxText)).toHaveValue("");
});

test("the window opens without waiting for a machine that does not answer", async ({ page }) => {
  const silent = net.createServer(() => {});
  await new Promise<void>((ready) => silent.listen(0, "127.0.0.1", ready));
  try {
    await page.evaluate(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (port) => (window as any).electron.ipcRenderer.invoke("ssh.profiles.write", [
        { id: "far", name: "far-away", host: "127.0.0.1", port, username: "dev", authMethod: "password", savedPassword: "x", fingerprint: `SHA256:${"A".repeat(43)}` },
      ]),
      (silent.address() as net.AddressInfo).port,
    );
    await expect.poll(() => page.evaluate(() => localStorage.getItem("tron_layout_v1"))).toBeTruthy();
    await page.addInitScript(() => {
      const layout = JSON.parse(localStorage.getItem("tron_layout_v1")!);
      const id = "ssh-0f0e0d0c-1111-4222-8333-444455556666";
      layout.tabs.push({ id: "far", title: "far-away", root: { type: "leaf", sessionId: id }, activeSessionId: id });
      layout.sessionSSHProfileIds = { [id]: "far" };
      localStorage.setItem("tron_layout_v1", JSON.stringify(layout));
    });
    await page.reload();
    await expect(page.locator(".xterm-screen").locator("visible=true")).toBeVisible({ timeout: 3000 });
    await expect(page.locator(".session-row", { hasText: "Connecting" })).toBeVisible();
  } finally {
    silent.close();
  }
});

test("a conversation that cannot be drawn leaves the window and its terminal working", async ({ page }) => {
  const id = await page.locator("[data-pane-session]").first().getAttribute("data-pane-session");
  // A plan as a confused model might make it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((id) => (window as any).__agentStore.updateState(id, { agentThread: [{ step: "plan", output: "", payload: { todos: [null] } }], isOverlayVisible: true }), id);
  const trouble = page.getByText("The conversation could not be shown.");
  await expect(trouble).toBeVisible();

  const box = page.locator('[data-testid="box"] textarea:visible').first();
  await box.fill("echo still-working");
  await box.press("Enter");
  await screen(page).toContain("still-working");

  // A low window shows one sheet at a time, and the command has brought the terminal to the front.
  const again = page.getByRole("button", { name: "New conversation" });
  if (!(await again.evaluate((el) => el.getBoundingClientRect().top < innerHeight && !el.closest("[inert]")))) await page.locator(sel.toggleConversation).click();
  await again.click();
  await expect(trouble).toHaveCount(0);
});


test("what somebody opens before the first shell is there stays open", async ({ page, electronApp }) => {
  await electronApp.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers;
    const create = handlers.get("terminal.create")!;
    // Nothing is left of the session before, as at the very first start.
    handlers.set("sessions.read", () => null);
    handlers.set("terminal.create", async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return create(...args);
    });
  });
  await page.addInitScript(() => localStorage.removeItem("tron_layout_v1"));
  await page.reload();
  await expect(page.locator(sel.session)).toHaveCount(0);
  await page.locator(sel.connectMachine).click();
  await page.locator(sel.remoteAddress).fill("sam@example.invalid");
  await expect(page.locator(sel.session)).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(page.locator(sel.remoteAddress)).toHaveValue("sam@example.invalid");
});

test("the window comes back where it was, as large as it was", async ({}, info) => { // eslint-disable-line no-empty-pattern
  const profile = info.outputPath("profile");
  const placeOf = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  let app = await launchTron(profile);
  try {
    await app.firstWindow();
    // Within the smallest screen of the machines that run this.
    const place = { x: 60, y: 70, width: 860, height: 560 };
    await app.evaluate(({ BrowserWindow }, place) => BrowserWindow.getAllWindows()[0].setBounds(place), place);
    expect(await placeOf(app)).toEqual(place);
    // It is kept a moment after the last movement.
    await expect.poll(() => fs.existsSync(path.join(profile, "window.json"))).toBe(true);
    await quitTron(app);
    app = await launchTron(profile);
    await app.firstWindow();
    expect(await placeOf(app)).toEqual(place);
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});
