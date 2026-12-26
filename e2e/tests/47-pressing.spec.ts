import fs from "node:fs";
import path from "node:path";
import type { Locator } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { startModel } from "../helpers/model";
import { TestServer } from "../helpers/server";
import { openProvider, openSettings } from "../helpers/settings";
import { onWindows } from "../helpers/shell";
import { startMachine } from "../helpers/ssh";
import { expectTidy } from "../helpers/tidy";

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

// People press the word at the end of a row. Every press leads somewhere, and what is missing is marked.

const pressEnd = async (row: Locator, clickCount = 1) => {
  const { width, height } = (await row.boundingBox())!;
  await row.click({ position: { x: width - 40, y: height / 2 }, clickCount });
};

const isMarked = async (field: Locator) => {
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toBeFocused();
};

test("Connect at the end of a row tries, then marks what the machine still wants", async ({ page, electronApp }) => {
  test.skip(onWindows, "The other machine runs its commands in /bin/sh.");
  const machine = await startMachine("WELCOME_IN\n$ ", "open sesame");
  try {
    const [user, host, port] = machine.address.split(/[@:]/);
    const ssh = path.join(await electronApp.evaluate(({ app }) => app.getPath("home")), ".ssh");
    fs.mkdirSync(ssh, { recursive: true });
    fs.writeFileSync(path.join(ssh, "config"), `Host tower\n  HostName ${host}\n  Port ${port}\n  User ${user}\n\nHost *\n  IdentityAgent none\n`);

    await page.locator(sel.connectMachine).click();
    const connect = page.locator(sel.connectPage);
    const tower = connect.locator(".connect-row", { hasText: "tower" });
    // Some press twice, and Cancel appears where Connect was.
    await pressEnd(tower.locator(".connect-bar"), 2);
    await page.locator(sel.hostKey).getByRole("button", { name: /It matches/ }).click();
    const password = tower.getByLabel("Password", { exact: true });
    const says = tower.locator(".connect-end > p");
    await expect(says).toHaveText("Tron found no SSH keys to try. Type the password, or use a key file.");
    await isMarked(password);
    await expectTidy(page, "a machine that wants a password");

    await page.keyboard.type("wrong");
    await expect(password).not.toHaveAttribute("aria-invalid");
    await page.keyboard.press("Enter");
    await expect(says).toHaveText("The password was not accepted.");
    await isMarked(password);
    await password.fill("open sesame");
    await tower.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(connect).toBeHidden();
    await expectScreen(page.locator(".xterm-screen:visible")).toContain("WELCOME_IN");
  } finally {
    await machine.stop();
  }
});

test("a password that was not saved is asked for at once, also after a double click and from the settings", async ({ page }) => {
  await page.evaluate(
    (attic) => window.electron!.ipcRenderer.invoke("ssh.profiles.write", [attic]),
    { id: "attic", name: "attic-pi", host: "127.0.0.1", port: 9, username: "sam", authMethod: "password" },
  );
  await page.locator(sel.connectMachine).click();
  const connect = page.locator(sel.connectPage);
  const attic = connect.locator(".connect-row", { hasText: "attic-pi" });
  const password = attic.getByLabel("Password", { exact: true });
  await pressEnd(attic.locator(".connect-bar"), 2);
  await expect(attic.locator(".connect-end > p")).toHaveText("Type the password for sam.");
  await isMarked(password);

  await page.keyboard.press("Escape");
  await expect(password).toBeHidden();
  await connect.getByRole("button", { name: "Back", exact: true }).click();
  await openSettings(page, "machines");
  await page.getByRole("button", { name: "Connect attic-pi" }).click();
  await expect(attic.locator(".connect-end > p")).toHaveText("Type the password for sam.");
  await isMarked(password);
});

test("a machine opens all the way, also when somebody types before it is open", async ({ page }) => {
  await page.evaluate(
    (attic) => window.electron!.ipcRenderer.invoke("ssh.profiles.write", [attic]),
    { id: "attic", name: "attic-pi", host: "127.0.0.1", port: 9, username: "sam", authMethod: "password" },
  );
  await page.locator(sel.connectMachine).click();
  const attic = page.locator(".connect-row", { hasText: "attic-pi" });
  await attic.locator(".connect-pick").click();
  await page.keyboard.type("x");
  // Its lower edge is uncovered last, and Connect stands there.
  await attic.getByRole("button", { name: "Connect", exact: true }).click({ timeout: 3_000 });
});

test("on a phone one tap opens the options of a machine, whatever the row shows then", async ({ browser }) => {
  const server = await TestServer.start();
  const saved = ["studio", "attic"].map((name) => ({ id: name, name, host: "127.0.0.1", port: 9, username: "sam", authMethod: "password" }));
  fs.writeFileSync(server.file("ssh-profiles.json"), JSON.stringify(saved));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const phone = await context.newPage();
    await phone.goto(await server.invite("?skip-setup=true"));
    await phone.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    await phone.locator(sel.connectMachine).tap();
    for (const { name } of saved) {
      const row = phone.locator(".connect-row", { hasText: name });
      await row.getByRole("button", { name: `Options for ${name}` }).tap();
      await expect(row.getByRole("button", { name: "More options" })).toBeVisible();
      // A finger leaves nothing behind that looks as if a mouse were there.
      await expect(row.getByRole("button", { name: `Close ${name}` })).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expectTidy(phone, `the options of ${name}`);
      await row.getByRole("button", { name: `Close ${name}` }).tap();
    }
    // What the row at the top does with Enter is there as well, beside its options.
    await phone.locator(sel.remoteAddress).fill("att");
    const attic = phone.locator(".connect-row[data-here]", { hasText: "attic" });
    await expect(attic.locator(".connect-slot > .button")).toBeVisible();
    await expectTidy(phone, "a machine that was found");
    if (process.env.LOOK_OUT) await phone.screenshot({ path: `${process.env.LOOK_OUT}/machine-found-phone.png` });
    await attic.getByRole("button", { name: "Options for attic" }).tap();
    await expect(attic.or(phone.locator(".connect-row[data-open]")).getByRole("button", { name: "More options" })).toBeVisible();
  } finally {
    await context.close();
    await server.end();
  }
});

test("the key of an empty box brings the words forward that say what to type", async ({ page }) => {
  const text = page.locator(sel.boxText);
  const words = page.locator(".composer-hint > span");
  await text.click();
  for (const press of [() => page.locator(sel.key).click(), () => page.keyboard.press("Enter")]) {
    await press();
    await expect(words).toHaveAttribute("data-missed");
    await expect(text).toBeFocused();
    await expect(words).not.toHaveAttribute("data-missed");
  }
  // Whoever begins to write has seen it.
  await page.locator(sel.key).click();
  await page.keyboard.type("l");
  await page.keyboard.press("Backspace");
  await expect(words).toBeVisible();
  await expect(words).not.toHaveAttribute("data-missed", { timeout: 200 });
});

test("Enter without an address says what to type", async ({ page }) => {
  await page.locator(sel.connectMachine).click();
  const address = page.locator(sel.remoteAddress);
  await expect(address).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#connect-note")).toHaveText("Type an address, like user@host.");
  await isMarked(address);
  await page.keyboard.type("s");
  await expect(address).not.toHaveAttribute("aria-invalid");
});

test("a provider opens from the end of its row, and its missing key is marked", async ({ page }) => {
  await openSettings(page);
  const row = page.locator(sel.provider("anthropic"));
  await pressEnd(row.locator(".provider-head"));
  const key = row.locator(sel.apiKeyInput);
  await expect(key).toBeVisible();
  await expect(row.getByRole("button", { expanded: true })).toBeVisible();
  await row.locator(sel.baseUrlConfirm).click();
  await expect(row.getByRole("status")).toContainText("Enter the API key for this provider.");
  await isMarked(key);
  await expectTidy(page, "a provider without its key");
});

test("Use opens the list of models when none is chosen", async ({ page }) => {
  const server = await startModel([]);
  try {
    await openSettings(page);
    const row = await openProvider(page, "openai-compat");
    await row.locator(sel.baseUrlInput).fill(server.address);
    await row.locator(sel.baseUrlConfirm).click();
    const use = row.locator(sel.useProvider("openai-compat"));
    await use.click();
    await expect(page.getByRole("dialog", { name: /^Models of / })).toBeVisible();
    await page.keyboard.type("quiet-model");
    await page.keyboard.press("Enter");
    await expect(row.locator(sel.modelSelect)).toContainText("quiet-model");
    await use.click();
    await expect(row).toContainText("In use");
  } finally {
    server.stop();
  }
});
