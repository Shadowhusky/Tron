import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { Client, freePort } from "../helpers/server";

/** Sessions of this computer, elsewhere: a signed-in device opens the terminals of the app. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const shell = (page: Page) => page.locator(".xterm-screen:visible").first();

async function run(page: Page, command: string, shows: string | RegExp) {
  await expect(shell(page).locator(".xterm-rows")).not.toHaveText(/^\s*$/);
  await shell(page).click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await expect(shell(page)).toContainText(shows);
}

/** Starts the app's web server on this computer only, and stops it afterwards. */
async function serving(page: Page, work: (url: string, ipc: <T>(channel: string, ...data: unknown[]) => Promise<T>) => Promise<void>) {
  const ipc = <T,>(channel: string, ...data: unknown[]) =>
    page.evaluate(([channel, data]) => window.electron.ipcRenderer.invoke(channel as string, ...(data as unknown[])), [channel, data] as const) as Promise<T>;
  const port = await freePort();
  expect((await ipc<{ success: boolean }>("webServer.start", port, false)).success).toBe(true);
  try {
    await work(`http://127.0.0.1:${port}`, ipc);
  } finally {
    await ipc("webServer.stop").catch(() => {});
  }
}

const sizeShown = 'echo "size-$(stty size | tr " " x)-end"';

test("a browser opens a terminal of the app: the same shell, sized for whoever typed last, let go when closed", async ({ page, browser }) => {
  await serving(page, async (url, ipc) => {
    await run(page, "echo from-the-app-$((6*7))", "from-the-app-42");
    const { code } = await ipc<{ code: string }>("devices.code");
    const phone = await (await browser.newContext({ viewport: { width: 1000, height: 460 } })).newPage();
    await phone.goto(`${url}/#${code}`);

    const inTheApp = phone.locator(".session-row[data-elsewhere]");
    await expect(inTheApp).toHaveCount(1, { timeout: 15_000 });
    await expect(inTheApp.locator(".session-note")).toHaveText("In the app");
    await inTheApp.locator(".session-open").click();
    await expect(inTheApp).toHaveCount(0);
    await expect(shell(phone)).toContainText("from-the-app-42");

    await run(phone, "echo from-the-phone-$((6*7))", "from-the-phone-42");
    await expect(shell(page)).toContainText("from-the-phone-42");

    const rows = (where: Page) => shell(where).locator(".xterm-rows > div").count();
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

test("a device reaches only the terminals of the app that it has opened, and none once it is removed", async ({ page }) => {
  await serving(page, async (url, ipc) => {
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
      await expect(other.invoke("app.open", { sessionId: "not-a-terminal" })).rejects.toThrow("That terminal is closed in the app.");

      expect(await opener.invoke("app.open", { sessionId: id })).toEqual({ sessionId: id, reconnected: true });
      expect(await opener.invoke("terminal.getHistory", id)).toContain("secret-42");
      write(opener, "echo opener-was-here-$((6*7))");
      await expect.poll(() => heardFrom(opener)).toContain("opener-was-here-42");
      await expect(shell(page)).toContainText("opener-was-here-42");
      expect(heardFrom(other)).toBe("");
      expect(await shell(page).textContent()).not.toContain("other-was-here-42");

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
