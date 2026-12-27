import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents, type Turn } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows, removeFolder } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";
import { expectTidy } from "../helpers/tidy";

/** What Claude Code says at the other end of an SSH connection can be read like at home. */

test.skip(onWindows, "The other computer runs on this one, and its shell needs a Unix.");
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC";
const TURNS: Record<string, Turn[]> = {
  "Fix the total in the cart": [
    { says: "I look at `src/cart.ts` first." },
    { uses: ["Read", { file_path: "/srv/shop/page.png" }], got: [{ type: "image", source: { type: "base64", media_type: "image/png", data: DOT } }] },
    { uses: ["Bash", { command: "npm test", description: "Run the tests" }], got: "14 passed" },
    { ends: "The **discount** was taken twice." },
  ],
  "Take a while": [{ uses: ["Bash", { command: "npm run build", description: "Build it" }], got: "built", takes: 9_000 }, { ends: "It is built now." }],
};

let profile: string;
let machine: Awaited<ReturnType<typeof startMachine>>;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
const pane = (on = page) => on.locator(sel.activeTab);
const screen = () => pane().locator(".xterm-screen:visible").first();
const talk = (on = page) => on.locator(sel.conversation).locator("visible=true");
const box = (on = page) => pane(on).locator(sel.boxText);

async function type(line: string) {
  await screen().click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

test.beforeEach(async () => {
  profile = fs.realpathSync(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
  machine = await startMachine("$ ", undefined, true);
  agents = new Agents(machine.home);
  fs.appendFileSync(path.join(machine.home, ".bash_profile"), "PS1='\\w \\$ '\n");
  agents.turns(TURNS);
  agents.knows("ship", "Ship what is done", "[where]");
  machine.write("shop/src/cart.ts", "export const total = 1\n");
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  app = await launchTron(profile);
  page = await app.firstWindow();
  page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await connectTo(page, machine.address);
  await expectScreen(screen(), 15_000).toMatch(/ \$ $/m);
  await type("cd shop && claude");
  await expectScreen(screen(), 15_000).toMatch(/^❯ ?$/m);
});
test.afterEach(async () => {
  await quitTron(app);
  await machine.stop();
  removeFolder(profile);
});

test("its words, steps and pictures can be read beside the terminal", async () => {
  await page.locator(sel.toggleConversation).locator("visible=true").click();
  await expect(talk().locator(".thread-head h3")).toHaveText("A new conversation");
  await type("Fix the total in the cart");
  await expect(talk().locator(".thread-head h3").last()).toHaveText("Fix the total in the cart", { timeout: 15_000 });
  await expect(talk()).toContainText("The discount was taken twice.", { timeout: 15_000 });
  await talk().locator(".step-line", { hasText: "page.png" }).click();
  await expect(talk().locator(".picture img")).toBeVisible();
  await expectTidy(page, "the words of an agent on a server");
  await look(page, "server-words");
});

test("after a break in the network they go on where they were", async () => {
  await page.locator(sel.toggleConversation).locator("visible=true").click();
  await type("Take a while");
  await expect(talk().locator(".step-line").last()).toContainText("npm run build", { timeout: 15_000 });
  machine.breakNetwork();
  await expect(page.getByTestId("disconnected-banner")).toBeVisible({ timeout: 20_000 });
  await expect(talk()).toContainText("Take a while");
  await page.waitForTimeout(8_000);
  machine.mendNetwork();
  await expect(talk()).toContainText("It is built now.", { timeout: 40_000 });
  await expect(talk().locator(".thread-head h3")).toHaveCount(1);
});

test("Codex too, and after a restart of Tron the conversation is found again", async () => {
  await type("/exit");
  await expectScreen(screen(), 15_000).toMatch(/ \$ $/m);
  await type("codex");
  await expectScreen(screen(), 15_000).toContain("OpenAI Codex");
  await type("Make the totals right");
  await expectScreen(screen(), 15_000).toContain("I looked into this");
  await page.locator(sel.toggleConversation).locator("visible=true").click();
  await expect(talk().locator(".thread-head h3")).toHaveText("Make the totals right", { timeout: 15_000 });
  await expect(talk()).toContainText("All eleven tests of the module pass on this machine.");

  await quitTron(app);
  app = await launchTron(profile);
  page = await app.firstWindow();
  await expectScreen(screen(), 30_000).toContain("I looked into this");
  await page.locator(sel.toggleConversation).locator("visible=true").click();
  await expect(talk().locator(".thread-head h3")).toHaveText("Make the totals right", { timeout: 20_000 });
});

test("one that has reached the limit of its plan goes on there as well", async () => {
  test.setTimeout(120_000);
  const until = Math.ceil(Date.now() / 1000 + 30) * 1000;
  agents.turns({ "Build it": [{ says: "I begin with the cart." }, { limit: { kind: "five_hour", until } }], continue: [{ ends: "It is built." }] });
  await type("Build it");
  await expectScreen(screen()).toContain("hit your 5-hour limit");
  const card = page.locator(".notice[data-kind=limit]");
  await card.getByRole("button", { name: "Go on then" }).click({ timeout: 20_000 });
  await expect(card).toHaveCount(0);
  await expectScreen(screen(), 90_000).toMatch(/continue[^]*It is built\./);
  expect(agents.asked()).toEqual(["Build it", "continue"]);
});

test("on a phone it is a chat as well, through the computer, with its commands and files at hand", async ({ browser }) => {
  await type("Fix the total in the cart");
  await expectScreen(screen(), 15_000).toContain("was taken twice");
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    const row = phone.locator(".session-row", { hasText: "The discount was taken twice." });
    await row.tap({ timeout: 20_000 });
    await expect(talk(phone).locator(".thread-head h3")).toHaveText("Fix the total in the cart");
    await box(phone).fill("Thank you. And the rounding?");
    await pane(phone).locator(sel.key).tap();
    await expect(talk(phone)).toContainText("I looked into this: Thank you. And the rounding?", { timeout: 30_000 });
    await expectTidy(phone, "the words of an agent on a server, on a phone");
    await look(phone, "server-phone");
    await box(phone).fill("/shi");
    await expect(phone.getByRole("option", { name: /\/ship/ })).toContainText("Ship what is done");
    await box(phone).fill("Look at @cart");
    await expect(phone.getByRole("option", { name: /cart\.ts/ })).toBeVisible();
    await look(phone, "server-files");
    await phone.context().close();
  });
});
