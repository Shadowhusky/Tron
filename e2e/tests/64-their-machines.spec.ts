import fs from "node:fs";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { servingFromApp, signedInBrowser, type Ipc } from "../helpers/appServer";
import { isAgentRequest, startModel } from "../helpers/model";
import { pastePictures } from "../helpers/pictures";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";
import { onWindows, runsAs } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";

/** What the app has open on another computer, on a phone: the same shell there, not one of this computer. */

test.skip(onWindows, "The other computer runs on this one, and its shell needs a Unix.");
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const shell = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

async function run(page: Page, command: string, shows: string | RegExp) {
  await shell(page).click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await expectScreen(shell(page)).toMatch(shows);
}

let machine: Awaited<ReturnType<typeof startMachine>>;
test.beforeEach(async ({ page }) => {
  machine = await startMachine("$ ", undefined, true);
  await connectTo(page, machine.address);
  await expectScreen(shell(page), 15_000).toMatch(/ \$ $/m);
});
test.afterEach(() => machine.stop());

/** A browser that shows the app's session there, because that one is in front in the app. */
async function openThere(browser: Browser, url: string, ipc: Ipc) {
  const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 1000, height: 620 } });
  const theirs = phone.locator(".machine").filter({ has: phone.getByRole("heading", { name: "sam@127.0.0.1" }) });
  await expect(theirs.locator(".session")).toHaveCount(1, { timeout: 15_000 });
  await expect(theirs.locator(".session-row[data-elsewhere]")).toHaveCount(0);
  await expect(phone.locator(".session-row[data-elsewhere] .session-note")).toHaveText("In the app");
  await look(phone, "their-list");
  return { phone, theirs };
}

test("a phone types into the shell that the app has there, and its files are the ones there", async ({ page, browser }) => {
  machine.write("orchard/pears.txt", "conference\n");
  await servingFromApp(page, async (url, ipc) => {
    await run(page, "cd orchard; echo from-the-app-$((6*7))", "from-the-app-42");
    const { phone } = await openThere(browser, url, ipc);
    await expectScreen(shell(phone)).toContain("from-the-app-42");
    await run(phone, "echo from-the-phone-$((6*7))", "from-the-phone-42");
    await expectScreen(shell(page)).toContain("from-the-phone-42");

    // The folder, its files and what a shell completes come from there.
    const place = phone.locator(".workspace-tab[data-active] .pane-path");
    await expect(place).toContainText("orchard");
    await look(phone, "their-session");
    const id = (await phone.locator("[data-pane-session]").locator("visible=true").first().getAttribute("data-pane-session"))!;
    const ask = (channel: string, about: object) => phone.evaluate(([channel, about]) => window.electron!.ipcRenderer.invoke(channel as string, about), [channel, { ...about, sessionId: id }] as const);
    expect(await ask("file.readFile", { filePath: machine.at("orchard/pears.txt"), ssh: true })).toMatchObject({ success: true, content: "conference\n" });
    expect(await ask("project.files", {})).toEqual(["pears.txt"]);
    expect(await ask("terminal.getCompletions", { prefix: "cat pea" })).toEqual(["cat pears.txt"]);

    // A picture for the agent there is copied over there.
    await pastePictures(phone, [[80, 60]], "", ".xterm-helper-textarea");
    await expectScreen(shell(phone)).toMatch(/\.png/);
    expect(fs.readdirSync(machine.home).filter((name) => name.startsWith("tron-pasted"))).toHaveLength(1);
  });
});

/** Asks something and goes on after a 1. */
const AGENT = `
process.stdout.write("\\x1b]0;◐ Move the queue\\x07\\x1b]7501;state=blocked:kind=permission\\x07Run the tests?");
process.stdin.setRawMode(true).on("data", (data) => String(data).includes("1") && process.stdout.write("\\x1b]7501;state=working\\x07\\r\\nrunning"));`;

test("a phone hears of an agent there that waits, and answers it", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, runsAs(test.info().outputPath(), "claude", AGENT), "Run the tests?");
    await page.locator(".session-open").first().click();
    // With more than one session there, the list shows itself on the first visit.
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const waits = phone.locator(".session-row[data-elsewhere]", { hasText: "Move the queue" });
    await expect(waits.locator(".session-note")).toHaveText("Needs you", { timeout: 15_000 });
    await look(phone, "their-agent-waits");
    await waits.locator(".session-open").tap();
    // What it says is kept over there. So nobody waits for its words here, and the terminal is there at once.
    await expect(phone.locator(".workspace-tab[data-active] .shell-screen:not([data-waiting])")).toBeVisible({ timeout: 3_000 });
    await expectScreen(shell(phone)).toContain("Run the tests?");
    await shell(phone).tap();
    await phone.keyboard.type("1");
    await expectScreen(shell(phone)).toContain("running");
    await page.locator(".session-open").last().click();
    await expectScreen(shell(page)).toContain("running");
    await look(phone, "their-agent-phone");
  });
});

test("one more terminal there from the phone, which the app has too", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, "mkdir -p deep; cd deep; echo ready-$((6*7))", "ready-42");
    const { phone, theirs } = await openThere(browser, url, ipc);
    await theirs.getByRole("button", { name: /^New session on/ }).click();
    await expect(theirs.locator(".session")).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator(".machine").last().locator(".session")).toHaveCount(2);
    await expectScreen(shell(phone), 15_000).toMatch(/ \$ $/m);
    await run(phone, 'echo "at ${HOME##*/}"', `at ${path.basename(machine.home)}`);
    // Whoever opened it closes it, in the app as well. The other one stays there.
    const mine = theirs.locator(".session").last();
    await mine.hover();
    await mine.locator('[data-testid^="tab-close-"]').click();
    await expect(theirs.locator(".session")).toHaveCount(1);
    await expect(page.locator(".machine").last().locator(".session")).toHaveCount(1, { timeout: 15_000 });
    await expect(page.locator(".machine").last().locator(".session-name")).toHaveText("deep");
  });
});

test("Tron's agent on the phone reads, writes and runs there, beside what already runs", async ({ page, browser }) => {
  machine.write("orchard/pears.txt", "conference\n");
  const steps = [
    { tool: "read_file", path: "pears.txt" },
    { tool: "write_file", path: "plums.txt", content: "victoria\n" },
    { tool: "execute_command", command: "cat plums.txt; echo ran-$((6*7))" },
    { tool: "final_answer", content: "Both kinds of fruit are there." },
  ];
  let heard = "";
  const model = await startModel(["far-model"], (asked) => {
    if (!isAgentRequest(asked)) return "Fruit";
    heard = asked;
    return JSON.stringify(steps.length > 1 ? steps.shift() : steps[0]);
  });
  try {
    await useServer(page, model.address, "far-model");
    await servingFromApp(page, async (url, ipc) => {
      await run(page, "cd orchard; sleep 600", "sleep 600");
      const { phone, theirs } = await openThere(browser, url, ipc);
      const conversation = await submit(phone, "Add the plums.");
      const allow = phone.locator(sel.approval).getByTestId("approval-allow");
      await expect(async () => {
        if (await allow.isVisible()) await allow.click();
        await expect(conversation).toContainText("Both kinds of fruit are there.", { timeout: 700 });
      }).toPass({ timeout: 40_000 });
      await look(phone, "their-agent");
      expect(machine.read("orchard/plums.txt")).toBe("victoria\n");
      expect(heard).toContain("conference");
      expect(heard).toContain("ran-42");
      await expect(theirs.locator(".session")).toHaveCount(1);
      await expectScreen(shell(page)).toMatch(/sleep 600\s*$/);
    });
  } finally {
    model.stop();
  }
});

test("the phone knows when that computer is offline, and when the session is over", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const { phone, theirs } = await openThere(browser, url, ipc);
    // It has the name that somebody gave it in the app.
    await page.locator(".session-open").last().dblclick();
    await page.locator(".session-rename").fill("Night shift");
    await page.keyboard.press("Enter");
    await expect(theirs.locator(".session-name")).toHaveText("Night shift");
    machine.breakNetwork();
    const banner = phone.getByTestId("disconnected-banner");
    await expect(banner).toContainText("Reconnecting to sam@127.0.0.1", { timeout: 15_000 });
    await expect(theirs.locator(".session-note")).toHaveText("Connecting");
    await look(phone, "their-offline");
    machine.mendNetwork();
    await expect(banner).toBeHidden({ timeout: 40_000 });
    await run(phone, "echo back-$((6*7))", "back-42");
    await phone.waitForTimeout(500);
    await expect(theirs.locator(".session-name")).toHaveText("Night shift");

    // Over in the app, it is over here. A reload does not bring a shell of this computer in its place.
    const row = page.locator(".session").last();
    await row.hover();
    await row.locator('[data-testid^="tab-close-"]').click();
    await expect(phone.getByTestId("pane-state")).toContainText("This session has ended.", { timeout: 20_000 });
    await look(phone, "their-end");
    await phone.reload();
    await expect(phone.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
    await expect(theirs).toHaveCount(0);
    await expect.poll(() => screenText(shell(phone))).not.toContain("back-42");
  });
});
