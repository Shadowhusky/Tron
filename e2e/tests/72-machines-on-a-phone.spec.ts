import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { servingFromApp, signedInBrowser, type Ipc } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows } from "../helpers/shell";
import { startMachine } from "../helpers/ssh";
import { expectTidy } from "../helpers/tidy";

/** The machines that are saved in the app, on a phone: they are all there, and the app connects, for it has the passwords. */

test.skip(onWindows, "The other computer runs on this one, and its shell needs a Unix.");
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const PASSWORD = "raspberry-only-for-the-app";
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(400), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const shell = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const row = (page: Page, name: string) => page.locator(".connect-row").filter({ hasText: name });

type Saved = { id: string; name: string; host: string; port: number; username: string; authMethod: string; savedPassword?: string; saveCredentials?: boolean; fingerprint?: string };
let machine: Awaited<ReturnType<typeof startMachine>>;
let pi: Saved;
test.beforeEach(async () => {
  machine = await startMachine("$ ", PASSWORD, true);
  pi = { id: "pi", name: "Pi", host: "127.0.0.1", port: machine.port, username: "sam", authMethod: "password", saveCredentials: true, savedPassword: PASSWORD };
});
test.afterEach(() => machine.stop());

const inTheApp = (ipc: Ipc) => ipc<Saved[]>("ssh.profiles.read");
async function openList(phone: Page) {
  await expect(phone.locator(".xterm-screen").first()).toBeVisible({ timeout: 15_000 });
  await phone.getByRole("button", { name: "Sessions" }).first().tap();
  await phone.locator(sel.connectMachine).tap();
  await expect(phone.locator(sel.connectPage)).toBeVisible();
}

test("one press connects a machine that is saved in the app, and the phone never sees its password", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await ipc("ssh.profiles.write", [{ ...pi, fingerprint: machine.fingerprint }]);
    await ipc("config.write", { ...(await ipc<object>("config.read")), machineColours: { "ssh:pi": "teal" } });
    await page.reload();
    await expect(page.locator(sel.box).first()).toBeVisible();
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    const told: string[] = [];
    phone.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => told.push(String(payload))));
    await phone.reload();
    await openList(phone);
    await expect(row(phone, "Pi")).toContainText(`sam@127.0.0.1:${pi.port}`);
    await expect(row(phone, "Pi")).toHaveAttribute("data-line", "teal");
    await look(phone, "machines-phone");
    await expectTidy(phone, "the machines on a phone");

    await row(phone, "Pi").locator(".connect-pick").tap();
    await expect(phone.locator(sel.connectPage)).toBeHidden({ timeout: 20_000 });
    await expectScreen(shell(phone), 15_000).toMatch(/ \$ $/m);
    await shell(phone).tap();
    await phone.keyboard.type('echo "at ${HOME##*/}"\n');
    await expectScreen(shell(phone)).toContain(`at ${path.basename(machine.home)}`);
    await look(phone, "machines-phone-shell");
    // The colour means the machine, on every screen and also when it changes.
    const pane = phone.locator(".workspace-tab[data-active] .terminal-pane");
    await expect(pane).toHaveAttribute("data-line", "teal");

    // It is a session of the app, which nobody was taken to.
    const theirs = page.locator(".machine").filter({ has: page.getByRole("heading", { name: "Pi" }) });
    await expect(theirs.locator(".session-row")).toHaveCount(1);
    await expect(page.locator(".session-row[aria-current], .session-row [aria-current]").first()).not.toContainText("Pi");
    await look(page, "machines-app");
    await theirs.getByRole("heading", { name: "Pi" }).click({ button: "right" });
    await page.getByRole("radio", { name: "Pink" }).click();
    await page.keyboard.press("Escape");
    await expect(pane).toHaveAttribute("data-line", "pink");
    await theirs.locator(".session-open").click();
    await expectScreen(shell(page)).toContain(`at ${path.basename(machine.home)}`);

    expect(told.join("")).toContain('"Pi"');
    expect(told.join("") + (await phone.evaluate(() => JSON.stringify(localStorage)))).not.toContain(PASSWORD);
    expect(await inTheApp(ipc)).toMatchObject([{ id: "pi", savedPassword: PASSWORD, lastConnected: expect.any(Number) }]);
  });
});

test("what is missing is asked on the phone, and kept in the app when somebody wants that", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await ipc("ssh.profiles.write", [{ ...pi, saveCredentials: false, savedPassword: undefined }]);
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await openList(phone);
    await row(phone, "Pi").locator(".connect-pick").tap();
    const password = phone.getByLabel("Password", { exact: true });
    await expect(password).toBeVisible();
    await password.fill("not-this-one");
    await phone.getByLabel("Save the password").check();
    await phone.locator(".connect-body").getByRole("button", { name: "Connect" }).tap();
    await phone.locator(sel.hostKey).getByRole("button", { name: /It matches/ }).tap();
    await expect(phone.locator(".connect-body")).toContainText("The password was not accepted.", { timeout: 20_000 });
    await look(phone, "machines-phone-asks");
    await password.fill(PASSWORD);
    await phone.locator(".connect-body").getByRole("button", { name: "Connect" }).tap();
    await expect(phone.locator(sel.connectPage)).toBeHidden({ timeout: 20_000 });
    await expectScreen(shell(phone), 15_000).toMatch(/ \$ $/m);
    await expect.poll(() => inTheApp(ipc)).toMatchObject([{ id: "pi", savedPassword: PASSWORD, saveCredentials: true, fingerprint: expect.any(String) }]);
  });
});

test("a change on the phone is one in the app, and what was saved on a phone before comes along", async ({ page, browser, electronApp }) => {
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  fs.mkdirSync(path.join(home, ".tron"), { recursive: true });
  fs.writeFileSync(path.join(home, ".tron", "ssh-profiles.json"), JSON.stringify([{ id: "nas", name: "Nas", host: "nas.local", port: 22, username: "sam", authMethod: "agent" }]));
  await servingFromApp(page, async (url, ipc) => {
    await ipc("ssh.profiles.write", [pi]);
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await openList(phone);
    await expect(row(phone, "Nas")).toBeVisible();
    await expect.poll(async () => (await inTheApp(ipc)).map(({ name }) => name)).toEqual(["Pi", "Nas"]);

    // Something new at the computer in the meantime stays there.
    await ipc("ssh.profiles.write", [...(await inTheApp(ipc)), { ...pi, id: "vps", name: "Vps", host: "vps.example" }]);
    await expect(row(phone, "Vps")).toBeVisible();
    await row(phone, "Nas").getByRole("button", { name: "Options for Nas" }).tap();
    const form = phone.locator(".connect-body");
    await form.getByRole("button", { name: "Remove" }).tap();
    await form.getByRole("button", { name: "Remove" }).tap();
    await expect(row(phone, "Nas")).toHaveCount(0);
    await expect.poll(async () => (await inTheApp(ipc)).map(({ name, savedPassword }) => [name, savedPassword])).toEqual([["Pi", PASSWORD], ["Vps", PASSWORD]]);
    await phone.reload();
    await openList(phone);
    await expect(row(phone, "Vps")).toBeVisible();
    await expect(row(phone, "Nas")).toHaveCount(0);
  });
});
