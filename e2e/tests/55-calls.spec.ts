import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import type { BrowserContext, BrowserContextOptions, Page } from "@playwright/test";
import { selfSigned } from "../../src/__tests__/fixtures/certificate";
import { startPushService } from "../../src/__tests__/fixtures/pushService";
import { expect, test } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { ipcOf, servingFromApp } from "../helpers/appServer";
import { GitHub } from "../helpers/github";
import { expectScreen } from "../helpers/screen";
import { freePort, TestServer } from "../helpers/server";
import { closeSettings, openSettings } from "../helpers/settings";
import { expectTidy } from "../helpers/tidy";
import { sel } from "../helpers/selectors";
import { onWindows, runsAs, runsNode } from "../helpers/shell";
import { makeShop } from "../helpers/shop";

/** A device whose page is closed is called when an agent needs somebody, and the call opens the session. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

type PushService = Awaited<ReturnType<typeof startPushService>>;
const PHONE: BrowserContextOptions = {
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1",
};
const shell = (page: Page) => page.locator(".xterm-screen:visible").first();
const box = (page: Page) => page.getByTestId("box-text").locator("visible=true").first();
const notice = (page: Page) => page.locator(".notice", { hasText: "Notifications" });
/** On a phone the way to the settings goes through the list of sessions. */
async function agentSettings(page: Page) {
  await page.getByRole("button", { name: "Sessions", exact: true }).first().tap();
  await page.locator(sel.tabSettings).tap();
  await page.getByTestId("settings-nav-agent").tap();
  return page.getByTestId("toggle-calls");
}

/** A browser without a screen may not ask anybody, and knows no push service. So the person says yes here, and the service is ours. */
async function mayBeCalled(context: BrowserContext, { subscription }: ReturnType<PushService["browser"]>, isOnHomeScreen = true) {
  await context.addInitScript(
    ([wants, isOnHomeScreen]) => {
      Object.defineProperty(navigator, "standalone", { value: isOnHomeScreen });
      if (!isOnHomeScreen) return void delete (window as { PushManager?: unknown }).PushManager;
      const kept = "test_subscription";
      const make = () => ({ options: { applicationServerKey: Uint8Array.from(JSON.parse(localStorage.getItem(kept)!)).buffer }, toJSON: () => wants, unsubscribe: async () => (localStorage.removeItem(kept), true) });
      Object.defineProperty(Notification, "permission", { get: () => localStorage.getItem("test_permission") ?? "default" });
      Notification.requestPermission = async () => (localStorage.setItem("test_permission", "granted"), "granted");
      PushManager.prototype.getSubscription = async () => (localStorage.getItem(kept) ? make() : null) as unknown as PushSubscription;
      PushManager.prototype.subscribe = async (options) => (localStorage.setItem(kept, JSON.stringify([...(options!.applicationServerKey as Uint8Array)])), make() as unknown as PushSubscription);
    },
    [subscription, isOnHomeScreen] as const,
  );
}

/** Works, asks something, and goes on after a 1. */
const AGENT = `
const say = (text) => process.stdout.write(text);
say("\\x1b]0;◐ Fix the login\\x07agent works");
setTimeout(() => say("\\x1b]7501;state=blocked:kind=permission\\x07\\r\\nRun the tests?"), 1500);
process.stdin.setRawMode(true).on("data", (data) => String(data).includes("1") && say("\\x1b]7501;state=working\\x07\\r\\nrunning"));`;

let service: PushService;
test.beforeEach(async () => {
  service = await startPushService();
});
test.afterEach(() => service.end());

test.describe("on a server of its own", () => {
  let server: TestServer;
  test.beforeEach(async () => {
    server = await TestServer.start();
  });
  test.afterEach(() => server.end());

  test("a phone is asked once, is called while Tron is closed there, and opens the session", async ({ browser }) => {
    const phone = service.browser("phone");
    const context = await browser.newContext(PHONE);
    await mayBeCalled(context, phone);
    let page = await context.newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expectScreen(shell(page)).toMatch(/\S/);

    await notice(page).getByRole("button", { name: "Turn on" }).tap();
    await expect(notice(page)).toHaveCount(0);
    await expect.poll(phone.heard).toMatchObject([{ title: "Notifications are on", tag: "welcome" }]);

    await box(page).fill(runsAs(server.home, "claude", AGENT));
    await page.keyboard.press("Enter");
    await expectScreen(shell(page)).toContain("Run the tests?");
    // Whoever looks at it needs no call.
    await page.waitForTimeout(4500);
    expect(phone.heard()).toHaveLength(1);
    await page.close();
    await expect.poll(() => phone.heard().slice(1), { timeout: 25_000 }).toMatchObject([{ title: "Fix the login", body: expect.stringMatching(/^Needs you/), app_badge: "1" }]);

    const [, { navigate }] = phone.heard();
    expect(navigate).toContain(`${server.url}/#session=`);
    page = await context.newPage();
    await page.goto(`${server.url}/?skip-setup=true`);
    await expectScreen(shell(page)).toContain("Run the tests?");
    await page.locator(".pane-menu").first().tap();
    await page.getByTestId("tab-create").tap();
    await expectScreen(shell(page)).not.toContain("Run the tests?");
    await page.evaluate((address) => (location.href = address), navigate.replace("/#", "/?skip-setup=true#"));
    await expectScreen(shell(page)).toContain("Run the tests?");
    expect(new URL(page.url()).hash).toBe("");

    // It was asked and has answered, so nobody asks again. The switch is in the settings.
    await expect(notice(page)).toHaveCount(0);
    const calls = await agentSettings(page);
    await expect(calls).toHaveAttribute("aria-checked", "true");
    await calls.tap();
    await expect(calls).toHaveAttribute("aria-checked", "false");
    await context.close();
    await new Promise((resolve) => setTimeout(resolve, 4500));
    expect(phone.heard()).toHaveLength(2);
  });

  test("a phone that has pushed hears how the checks went, while Tron is closed there", async ({ browser }) => {
    test.skip(onWindows, "GitHub's program is an .exe there, and a stand-in cannot be one");
    const agents = new Agents(server.home);
    const github = new GitHub(agents);
    const shop = makeShop(agents);
    execFileSync("git", ["remote", "add", "origin", "https://github.com/sam/shop.git"], { cwd: shop });
    await server.stop();
    await server.start({ ...agents.env, TRON_TEST_PACE: "0.1" });
    const phone = service.browser("phone");
    const context = await browser.newContext(PHONE);
    await mayBeCalled(context, phone);
    const page = await context.newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await notice(page).getByRole("button", { name: "Turn on" }).tap();
    await expectScreen(shell(page)).toMatch(/\S/);
    github.checks({ units: null, "app (windows-latest, 1)": null });
    await box(page).fill("cd ~/Projects/shop && git commit -qam 'Round once' && git push -q origin main");
    await page.keyboard.press("Enter");
    await expect.poll(() => github.asked.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await page.close();
    github.checks({ units: "success", "app (windows-latest, 1)": "failure" });
    await expect.poll(() => phone.heard().slice(1), { timeout: 40_000 }).toMatchObject([{ title: "shop", body: expect.stringMatching(/^1 of 2 checks failed/) }]);
    await context.close();
  });

  test("an iPhone is shown how Tron gets onto its home screen, and is signed in there", async ({ browser }) => {
    const context = await browser.newContext(PHONE);
    await mayBeCalled(context, service.browser("phone"), false);
    const page = await context.newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expectScreen(shell(page)).toMatch(/\S/);
    await expect(notice(page)).toHaveCount(0);
    const offer = page.locator(".notice", { hasText: "Home Screen" });
    await offer.getByRole("button", { name: "Add" }).tap();
    await expect(page.getByTestId("home-screen")).toBeVisible();
    await page.getByTestId("home-screen").getByRole("button", { name: "Done" }).tap();
    await page.reload();
    await expectScreen(shell(page)).toMatch(/\S/);
    await expect(offer).toHaveCount(0);

    await (await agentSettings(page)).tap();
    const steps = page.getByTestId("home-screen");
    await expect(steps.getByRole("listitem")).toHaveCount(3);
    await expect(steps.getByTestId("home-code")).toHaveText(/^[A-Z0-9]{4} [A-Z0-9]{4}$/);
    // The icon takes the address along as it is now.
    const address = page.url();
    expect(address).toMatch(/#[A-Z0-9]{8}$/);
    await steps.getByRole("button", { name: "Done" }).tap();
    await expect(steps).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe("");

    const app = await browser.newContext(PHONE);
    await mayBeCalled(app, service.browser("app"));
    const opened = await app.newPage();
    await opened.goto(address);
    await expectScreen(shell(opened)).toMatch(/\S/);
    await expect(notice(opened).getByRole("button", { name: "Turn on" })).toBeVisible();
    await expect(opened.locator(".notice", { hasText: "Home Screen" })).toHaveCount(0);

    // With the cookies that iOS takes along, it is the same device, also when the code is no longer good.
    const later = await browser.newContext(PHONE);
    await later.addCookies(await context.cookies(`${server.url}/api/device`));
    const again = await later.newPage();
    await again.goto(address);
    await expectScreen(shell(again)).toMatch(/\S/);
    expect(await again.evaluate(() => localStorage.getItem("tron_device_token"))).toBe(await page.evaluate(() => localStorage.getItem("tron_device_token")));
  });

  test("an Android phone asks itself whether to add Tron", async ({ browser }) => {
    const context = await browser.newContext({ ...PHONE, userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" });
    const address = await server.invite("?skip-setup=true");
    const page = await context.newPage();
    await page.goto(address);
    await expectScreen(shell(page)).toMatch(/\S/);
    await page.evaluate(() => {
      const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: async () => ((document.title = "asked"), { outcome: "dismissed" }) });
      window.dispatchEvent(event);
    });
    const offer = page.locator(".notice", { hasText: "Home Screen" });
    await offer.getByRole("button", { name: "Add" }).tap();
    await expect(page).toHaveTitle("asked");
    await expect(page.getByTestId("home-screen")).toHaveCount(0);
    await expect(offer).toHaveCount(0);
    await page.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    await expect(page.locator(sel.tabSettings)).toBeVisible();
    await expect(offer).toHaveCount(0);
    await context.close();
  });

  test("the way to the home screen covers nothing that somebody reads, and stands in the list of sessions", async ({ browser }) => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    const offer = page.locator('.notices[data-place="corner"] .notice', { hasText: "Home Screen" });
    await expect(offer).toBeVisible();
    await page.getByTestId("toggle-agent").locator("visible=true").first().tap();
    await expect(offer).toHaveCount(0);

    await page.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    await page.locator('.notices[data-place="sidebar"]').getByRole("button", { name: "Add" }).tap();
    const steps = page.getByTestId("home-screen");
    await expectTidy(page, "how Tron gets onto the home screen");
    await steps.getByRole("button", { name: "Done" }).tap();
    await page.getByTestId("toggle-agent").locator("visible=true").first().tap();
    await expect(page.locator(".notice", { hasText: "Home Screen" })).toHaveCount(0);
    await context.close();
  });

  test("an Android phone without a question of its own shows where Tron is added", async ({ browser }) => {
    const context = await browser.newContext({ ...PHONE, userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" });
    const page = await context.newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expectScreen(shell(page)).toMatch(/\S/);

    await page.evaluate(() => window.dispatchEvent(new CustomEvent("tron:homeScreen")));
    await expect(page.getByTestId("home-screen")).toContainText("Install app");
    await expect(page.getByTestId("home-code")).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe("");
    await context.close();
  });

  test("without HTTPS a press on the switch says what is missing", async ({ browser }) => {
    const context = await browser.newContext(PHONE);
    await context.addInitScript(() => Object.defineProperty(window, "isSecureContext", { value: false }));
    const page = await context.newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expectScreen(shell(page)).toMatch(/\S/);
    await (await agentSettings(page)).tap();
    await expect(page.getByRole("dialog", { name: "First an address with HTTPS" })).toContainText("TRON_HTTPS=tailscale");
  });
});

test.describe("from the app", () => {
  test.use({ appEnv: { TRON_TEST_AWAY: "1" } });

  test("a phone is called about a terminal of the app, and a press on it opens that one", async ({ page, browser }, info) => {
    const phone = service.browser("phone");
    await servingFromApp(page, async (url, ipc) => {
      const context = await browser.newContext(PHONE);
      await mayBeCalled(context, phone);
      const { code } = await ipc<{ code: string }>("devices.code");
      const there = await context.newPage();
      await there.goto(`${url}/?skip-setup=true#${code}`);
      await expectScreen(shell(there), 15_000).toMatch(/\S/);
      await notice(there).getByRole("button", { name: "Turn on" }).tap();
      await expect.poll(phone.heard).toHaveLength(1);
      await there.close();

      await expectScreen(shell(page)).toMatch(/\S/);
      await shell(page).click();
      await page.keyboard.type(runsAs(info.outputPath(), "claude", AGENT));
      await page.keyboard.press("Enter");
      await expectScreen(shell(page)).toContain("Run the tests?");
      await expect.poll(() => phone.heard().slice(1), { timeout: 25_000 }).toMatchObject([{ title: "Fix the login", body: expect.stringMatching(/^Needs you/) }]);

      const again = await context.newPage();
      await again.goto(phone.heard()[1].navigate);
      await expectScreen(shell(again)).toContain("Run the tests?");
      await expect(again.locator(".session-row[data-elsewhere]")).toHaveCount(0);
    });
  });
});

test.describe("from the app, about a command", () => {
  test.use({ appEnv: { TRON_TEST_AWAY: "1" } });

  test("a phone is told when one that took long has ended, and how", async ({ page, browser }, info) => {
    const phone = service.browser("phone");
    await servingFromApp(page, async (url, ipc) => {
      const context = await browser.newContext(PHONE);
      await mayBeCalled(context, phone);
      const { code } = await ipc<{ code: string }>("devices.code");
      const there = await context.newPage();
      await there.goto(`${url}/?skip-setup=true#${code}`);
      await expectScreen(shell(there), 15_000).toMatch(/\S/);
      const calls = await agentSettings(there);
      await calls.tap();
      await expect.poll(phone.heard).toHaveLength(1);
      await there.close();

      await expectScreen(shell(page)).toMatch(/\S/);
      const line = runsNode(info.outputPath(), 'setTimeout(() => (console.log("tests " + "over"), process.exit(3)), 16_000)');
      await box(page).fill(line);
      await page.keyboard.press("Enter");
      await expectScreen(shell(page), 30_000).toContain("tests over");
      await expect.poll(() => phone.heard().slice(1), { timeout: 15_000 }).toMatchObject([{ title: line.slice(0, 120), body: expect.stringMatching(/^Failed after 1[67] s/) }]);
      expect(phone.heard()[1].navigate).toContain(`${url}/#session=`);
    });
  });
});

// The command of Tailscale is a file that a shell runs.
const onlyWithShell = process.platform === "win32" ? test.skip : test;
onlyWithShell("the address with HTTPS comes from Tailscale, once somebody has said yes", async ({ page }, info) => {
  const name = "studio.tail1234.ts.net";
  const profile = await page.evaluate(async () => (await window.electron.ipcRenderer.getSystemPaths()).home).then((home) => path.dirname(home));
  const { cert, key } = selfSigned(name);
  const pems = info.outputPath("pems.txt");
  fs.writeFileSync(pems, `${cert}${key}`);
  const tailscale = (domains: string[]) =>
    fs.writeFileSync(path.join(profile, "tailscale"), `#!/bin/sh\nif [ "$1" = status ]; then echo '{"BackendState":"Running","CertDomains":${JSON.stringify(domains)}}'; else cat "${pems}"; fi\n`, { mode: 0o755 });
  tailscale([]);

  const port = await freePort();
  await openSettings(page, "remote-access");
  await page.evaluate(async (webServer) => {
    const ipc = window.electron.ipcRenderer;
    await ipc.writeConfig({ ...(await ipc.readConfig()), webServer });
  }, { enabled: false, port, expose: true, signInTold: true });
  await page.reload();
  await openSettings(page, "remote-access");
  await page.getByTestId("toggle-webServer").click();
  await expect(page.getByText("No device can use this computer yet.")).toBeVisible({ timeout: 15_000 });

  const row = page.getByTestId("toggle-https");
  await row.click();
  await expect(page.getByRole("dialog", { name: "Use HTTPS over Tailscale?" })).toContainText("public list");
  await page.getByTestId("use-https").click();
  const trouble = page.getByTestId("https-trouble");
  await expect(trouble).toContainText("HTTPS is off in your Tailscale network", { timeout: 45_000 });
  tailscale([name]);
  await trouble.getByRole("button", { name: "Try again" }).click();
  await expect(row).toContainText(`https://${name}:${port}`, { timeout: 20_000 });
  await expect(trouble).toHaveCount(0);

  const answer = await new Promise<string>((resolve, reject) =>
    https.get({ host: "127.0.0.1", port, path: "/", servername: name, ca: cert, agent: false }, (res) => {
      let said = "";
      res.on("data", (part) => (said += part)).on("end", () => resolve(said));
    }).on("error", reject),
  );
  expect(answer).toContain("<title>Tron</title>");
  // The other addresses go on as before.
  expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200);

  await page.getByTestId("add-device-open").click();
  await expect(page.getByTestId("add-device-address")).toHaveText(`https://${name}:${port}`);
  await expect(page.getByTestId("add-device")).toContainText("that has Tailscale too");
  await page.getByTestId("add-device-done").click();

  await row.click();
  await expect(row).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => ipcOf(page)<{ running: boolean }>("webServer.status").then(({ running }) => running), { timeout: 15_000 }).toBe(true);
  await page.getByTestId("toggle-webServer").click();
  await closeSettings(page);
});
