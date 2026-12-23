import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen, screenText } from "../helpers/screen";
import { Client } from "../helpers/server";
import { FULL_SCREEN, runsNode } from "../helpers/shell";

/** Sessions of this computer, elsewhere: a signed-in device opens the terminals of the app. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const shell = (page: Page) => page.locator(".xterm-screen:visible").first();

async function run(page: Page, command: string, shows: string | RegExp) {
  await expectScreen(shell(page)).toMatch(/\S/);
  await shell(page).click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await expectScreen(shell(page)).toMatch(shows);
}

const sizeShown = 'echo "size-$(stty size | tr " " x)-end"';

test("a browser opens a terminal of the app: the same shell, sized for whoever typed last, let go when closed", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, "echo from-the-app-$((6*7))", "from-the-app-42");
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 1000, height: 460 } });

    const inTheApp = phone.locator(".session-row[data-elsewhere]");
    await expect(inTheApp).toHaveCount(1, { timeout: 15_000 });
    await expect(inTheApp.locator(".session-note")).toHaveText("In the app");
    await inTheApp.locator(".session-open").click();
    await expect(inTheApp).toHaveCount(0);
    await expectScreen(shell(phone)).toContain("from-the-app-42");

    await run(phone, "echo from-the-phone-$((6*7))", "from-the-phone-42");
    await expectScreen(shell(page)).toContain("from-the-phone-42");

    const rows = async (where: Page) => (await screenText(shell(where))).split("\n").length;
    const [phoneRows, appRows] = [await rows(phone), await rows(page)];
    expect(phoneRows).not.toBe(appRows);
    await run(phone, sizeShown, new RegExp(`size-${phoneRows}x\\d+-end`));
    await run(page, sizeShown, new RegExp(`size-${appRows}x\\d+-end`));

    // Closing it in the browser lets go of it: the shell goes on in the app, and the browser can open it again.
    const opened = phone.locator(".session").last();
    await opened.hover();
    await opened.locator('[data-testid^="tab-close-"]').click();
    await expect(inTheApp).toHaveCount(1, { timeout: 20_000 });
    await run(page, "echo still-here-$((6*7))", "still-here-42");
  });
});

test("a browser gets a terminal as the app shows it, also while a program has its whole screen", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, runsNode(test.info().outputPath(), FULL_SCREEN), "FULL SCREEN");
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 1000, height: 460 } });
    await phone.locator(".session-row[data-elsewhere] .session-open").click({ timeout: 15_000 });
    await expectScreen(shell(phone)).toMatch(/^FULL SCREEN/);
    // The keys that somebody presses there go to the program, and both see what it says.
    await shell(phone).click();
    await expectScreen(shell(page)).toContain('heard "\\u001b[<0;');
    await phone.keyboard.press("ArrowUp");
    for (const where of [page, phone]) await expectScreen(shell(where)).toContain('heard "\\u001bOA"');
    await phone.keyboard.press("q");
    await expectScreen(shell(phone)).not.toContain("FULL SCREEN");
  });
});

test("a device reaches only the terminals of the app that it has opened, and none once it is removed", async ({ page }) => {
  await servingFromApp(page, async (url, ipc) => {
    const signIn = async (name: string) => {
      const { code } = await ipc<{ code: string }>("devices.code");
      const client = new Client(url);
      expect((await client.signIn({ code, page: "main", visit: name, device: { name, kind: "phone" } })).type).toBe("mode");
      return client;
    };
    const opener = await signIn("Opener");
    const other = await signIn("Other");
    try {
      const [{ id }] = await opener.invoke("app.sessions");
      const write = (client: Client, text: string) => client.send({ type: "send", channel: "terminal.write", data: { id, data: `${text}\r` } });
      const heardFrom = (client: Client) => client.heard.filter((m) => m.channel === "terminal.incomingData" && m.data.id === id).map((m) => m.data.data).join("");

      // Not opened: nothing goes in, and nothing of the app comes out.
      await run(page, "echo secret-$((6*7))", "secret-42");
      write(other, "echo other-was-here-$((6*7))");
      expect(await other.invoke("terminal.getHistory", id)).not.toContain("secret-42");
      expect(JSON.stringify(await other.invoke("terminal.getPicture", { sessionId: id }))).not.toContain("secret-42");
      await expect(other.invoke("app.open", { sessionId: "not-a-terminal" })).rejects.toThrow("That terminal is closed in the app.");

      expect(await opener.invoke("app.open", { sessionId: id })).toEqual({ sessionId: id, reconnected: true });
      expect(await opener.invoke("terminal.getHistory", id)).toContain("secret-42");
      expect((await opener.invoke("terminal.getPicture", { sessionId: id })).text).toContain("secret-42");
      write(opener, "echo opener-was-here-$((6*7))");
      await expect.poll(() => heardFrom(opener)).toContain("opener-was-here-42");
      await expectScreen(shell(page)).toContain("opener-was-here-42");
      expect(heardFrom(other)).toBe("");
      expect(await screenText(shell(page))).not.toContain("other-was-here-42");

      // Removed, it hears nothing more, and the app's shell goes on.
      const devices = await ipc<{ id: string; name: string }[]>("devices.list");
      expect(await ipc("devices.remove", devices.find((device) => device.name === "Opener")!.id)).toBe(true);
      expect(await opener.untilClosed()).toBe(true);
      const heard = heardFrom(opener);
      await run(page, "echo after-$((6*7))", "after-42");
      expect(heardFrom(opener)).toBe(heard);
    } finally {
      opener.close();
      other.close();
    }
  });
});
