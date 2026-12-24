import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { isAgentRequest, startModel } from "../helpers/model";
import { pastePictures } from "../helpers/pictures";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { Client } from "../helpers/server";
import { closeSettings, openProvider, openSettings } from "../helpers/settings";
import { FULL_SCREEN, runsAs, runsNode } from "../helpers/shell";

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

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
/** The list shows itself when a phone comes for the first time. */
async function openOnPhone(phone: Page) {
  await phone.locator(".session-row[data-elsewhere] .session-open").tap({ timeout: 15_000 });
}

test("a browser opens a terminal of the app: the same shell, let go when closed", async ({ page, browser }) => {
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

    // Closing it in the browser lets go of it: the shell goes on in the app, and the browser can open it again.
    const opened = phone.locator(".session").last();
    await opened.hover();
    await opened.locator('[data-testid^="tab-close-"]').click();
    await expect(inTheApp).toHaveCount(1, { timeout: 20_000 });
    await run(page, "echo still-here-$((6*7))", "still-here-42");
  });
});

/** Says its size at the start, and whenever it gets another one. */
const SIZES = `
const say = () => process.stdout.write("\\r\\nsize " + process.stdout.columns + "x" + process.stdout.rows);
process.stdin.setRawMode(true).resume();
process.stdout.on("resize", say);
say();`;

test("a terminal has the size of the screen where somebody is", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, runsNode(test.info().outputPath(), SIZES), /^size \d+x\d+/m);
    const id = await firstSession(page);
    /** The size that this screen has room for is the one the program was told last. */
    const leads = async (where: Page) => {
      const readCols = () => where.evaluate((id) => window.__tronScroll?.(id)?.cols ?? 0, id);
      await expect.poll(readCols).toBeGreaterThan(0);
      const cols = await readCols();
      const rows = (await screenText(shell(where))).split("\n").length;
      await expectScreen(shell(page)).toMatch(new RegExp(`size ${cols}x${rows}\\s*$`));
    };
    await leads(page);
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await openOnPhone(phone);
    await expectScreen(shell(phone)).toContain("size ");
    await leads(phone);
    await shell(page).click();
    await leads(page);
    await shell(phone).tap();
    await leads(phone);
    // Once is enough for the list to show itself.
    await phone.reload();
    await leads(phone);
    await phone.waitForTimeout(500);
    await expect(phone.getByRole("button", { name: "Sessions" })).toBeInViewport();
    await expect(phone.locator(sel.tabBar)).toBeHidden();
    // Nobody is there any more.
    await phone.close();
    await leads(page);
  });
});

/** Stands for Claude Code: a paste comes in one piece, the path of a picture becomes a picture after a moment, and it shows what it got. */
const AGENT = `
const { statSync } = require("node:fs");
const heard = [];
let line = "", pictures = 0;
const draw = () => process.stdout.write("\\x1b[2J\\x1b[H" + heard.join("\\r\\n") + "\\r\\nagent-box> " + line);
process.stdin.setRawMode(true).on("data", (data) => {
  for (const [piece, pasted] of String(data).matchAll(/\\x1b\\[200~([^]*?)\\x1b\\[201~|[^\\x1b\\r]+|[^]/g)) {
    const picture = /^["']?(.*\\.png)["']? $/.exec(pasted ?? "")?.[1];
    if (picture) setTimeout(() => { statSync(picture); line += "[Image #" + ++pictures + "] "; draw(); }, 400);
    else if (piece === "\\r") heard.push("sent: " + line), (line = "");
    else if (pasted !== undefined) line += pasted;
    else heard.push("key: " + JSON.stringify(piece));
  }
  draw();
});
process.stdout.write("\\x1b[?2004h\\x1b]0;✳ Claude Code\\x07");
process.stdout.on("resize", draw);
draw();`;

test("on a phone, the box writes to the agent in the terminal, and pictures go along", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, runsAs(test.info().outputPath(), "claude", AGENT), "agent-box>");
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await openOnPhone(phone);
    // The phone has a session of its own as well.
    const box = phone.locator(sel.box).locator("visible=true");
    const text = box.locator(sel.boxText);
    const key = (name: string) => box.getByTestId("terminal-keys").getByRole("button", { name });
    await expect(box).toContainText("What you type goes to Claude Code");
    await key("esc").tap();
    await expectScreen(shell(phone)).toContain('key: "\\u001b"');
    // Claude Code changes its mode with this one, and no keyboard of a phone has it.
    await key("ctrl").tap();
    await key("Shift Tab").tap();
    await expectScreen(shell(phone)).toContain('key: "[Z"');
    await key("ctrl").tap();

    // What means something to Tron's own agent goes to this one here.
    await text.fill("/clear");
    await text.press("Enter");
    await expectScreen(shell(phone)).toContain("sent: /clear");
    await expect(text).toHaveValue("");

    await pastePictures(phone, [[800, 600], [600, 800]]);
    await expect(box.locator(".picture")).toHaveCount(2);
    await text.fill("Look at these");
    await expect(box).toContainText("Claude Code");
    await box.getByRole("button", { name: "Send" }).tap();
    await expectScreen(shell(phone)).toContain("sent: [Image #1] [Image #2] Look at these");
    await expect(box.locator(".picture")).toHaveCount(0);

    // An empty line could say yes to a question that has just come up.
    await text.press("Enter");
    await phone.waitForTimeout(500);
    expect((await screenText(shell(phone))).match(/sent:/g)).toHaveLength(2);
  });
});

test("a phone asks the models of the app, and never sees a key", async ({ page, browser }) => {
  const KEY = "sk-only-for-the-computer";
  const heard: string[] = [];
  const model = await startModel(["home-model"], (asked, { authorization }) => {
    if (!isAgentRequest(asked)) return "Greeting";
    heard.push(String(authorization));
    return JSON.stringify({ tool: "final_answer", content: "Hello from the computer." });
  });
  const stranger = await startModel(["home-model"], (_, { authorization }) => void heard.push(`stranger ${authorization}`));
  try {
    await openSettings(page);
    const row = await openProvider(page, "openai-compat");
    await row.locator(sel.baseUrlInput).fill(model.address);
    await row.locator(sel.apiKeyInput).fill(KEY);
    await row.locator(sel.baseUrlConfirm).click();
    await expect(row.locator(sel.modelSelect)).toContainText("home-model");
    await row.locator(sel.useProvider("openai-compat")).click();
    await closeSettings(page);

    await servingFromApp(page, async (url, ipc) => {
      const phone = await (await browser.newContext(PHONE)).newPage();
      const told: string[] = [];
      phone.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => told.push(String(payload))));
      const { code } = await ipc<{ code: string }>("devices.code");
      await phone.goto(`${url}/#${code}`);
      // Tron is set up already, on the computer.
      const box = phone.locator(sel.box).locator("visible=true");
      await expect(box).toContainText("home-model");
      await expect(phone.locator(".session-row[data-elsewhere]")).toBeInViewport();
      await phone.keyboard.press("Escape");
      await submit(phone, "Say hello");
      await expect(phone.locator(".answer")).toContainText("Hello from the computer.", { timeout: 20_000 });
      expect(heard).toEqual([`Bearer ${KEY}`]);
      expect(told.join("")).toContain("lent:openai-compat");
      expect(told.join("") + (await phone.evaluate(() => JSON.stringify(localStorage)))).not.toContain(KEY);

      // It goes to nobody else, whatever a device asks for.
      const answer = await phone.evaluate(async (to) => {
        const headers = { "X-Tron-Token": localStorage.getItem("tron_device_token")!, "X-Target-Base": to, Authorization: "Bearer lent:openai-compat" };
        return (await fetch("/api/ai-proxy/v1/chat/completions", { method: "POST", headers, body: "{}" })).status;
      }, stranger.address);
      expect(answer).toBe(401);
      expect(heard).toHaveLength(1);

      // The computer's choice is the phone's, until somebody makes another one there.
      await phone.reload();
      await expect(box).toContainText("home-model");
      expect(JSON.stringify(await phone.evaluate(() => window.electron!.ipcRenderer.invoke("config.read")))).not.toContain(KEY);
    });
  } finally {
    model.stop();
    stranger.stop();
  }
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
    // On a busy computer it comes together with what the click sent last.
    for (const where of [page, phone]) await expectScreen(shell(where)).toMatch(/heard ".*\\u001bOA"/);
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
