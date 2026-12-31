import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { Agents } from "../helpers/agents";
import { mayPress, pressEverything, TAKES_MS, type Screens } from "../helpers/presses";
import { expectScreen, firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const shown = (page: Page, selector: string) => page.locator(`${selector}:visible`).first();
const sessions = (page: Page) => page.getByRole("button", { name: "Sessions", exact: true }).first().tap();
const settings = async (page: Page, section?: string) => {
  await sessions(page);
  await shown(page, sel.tabSettings).tap();
  if (section) await shown(page, sel.settingsNav(section)).tap();
};
const agent = async (page: Page, state: object) =>
  page.evaluate(
    ([id, state]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const store = (window as any).__agentStore;
      store.updateState(id, { ...(state as object), permissionResolve: () => store.updateState(id, { pendingCommand: null, isAgentRunning: false }) });
    },
    [await firstSession(page), state] as const,
  );
const THREAD = [
  { step: "separator", output: "Clean up" },
  { step: "executed", output: "git status\n---\nnothing to commit", payload: { tool: "execute_command", command: "git status" } },
  { step: "done", output: "It is **clean**, see [the docs](https://example.org).\n\n```sh\ngit push\n```" },
];

const talk = async (page: Page) => {
  const screen = shown(page, ".xterm-screen");
  await screen.tap();
  await page.keyboard.type("claude");
  await page.keyboard.press("Enter");
  await expectScreen(screen).toMatch(/^❯ ?$/m);
  await page.keyboard.type("What is in this folder?");
  await page.keyboard.press("Enter");
  await expectScreen(screen).toContain("I looked into this");
  await shown(page, sel.toggleConversation).tap();
  await expect(shown(page, ".answer")).toContainText("I looked into this");
};

const SCREENS: Screens = {
  "a terminal": async () => {},
  "the sessions": sessions,
  "the settings": (page) => settings(page),
  ...Object.fromEntries(["models", "agent", "tools", "appearance", "machines", "remote-access", "shortcuts", "storage"].map((id) => [`settings, ${id}`, (page) => settings(page, id)])),
  "a machine to connect": async (page) => (await sessions(page), await shown(page, sel.connectMachine).tap()),
  "the menu of the key": (page) => shown(page, sel.keyMenu).tap(),
  "what goes along": (page) => page.getByTestId("box-add").tap(),
  "a conversation": (page) => agent(page, { agentThread: THREAD, isOverlayVisible: true }),
  "a question": async (page) => (await agent(page, { agentThread: THREAD, isOverlayVisible: true, isAgentRunning: true, pendingCommand: "git push", pendingKind: "command" }), await page.waitForTimeout(600)),
  "the words of Claude Code": talk,
  "the search": (page) => page.evaluate(() => void window.dispatchEvent(new Event("tron:openCommandPalette"))),
};

test("every press on a phone leads somewhere", async ({ browser }) => {
  test.skip(!mayPress);
  test.setTimeout(TAKES_MS);
  const server = await TestServer.start();
  const agents = new Agents(server.home);
  await server.stop();
  fs.writeFileSync(server.file("ssh-profiles.json"), JSON.stringify([
    { id: "a", name: "studio", host: "127.0.0.1", port: 9, username: "dev", authMethod: "password", savedPassword: "x" },
    { id: "b", name: "attic", host: "127.0.0.1", port: 9, username: "sam", authMethod: "password" },
  ]));
  await server.start(agents.env);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  // Nothing opens beside the page, and what is copied is only noted.
  await context.addInitScript(() => {
    const did = ((window as unknown as { did: string[] }).did = []) as string[];
    window.open = (address) => (did.push(`opens ${address}`), null);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void did.push(`copies ${text}`), readText: async () => "" } });
  });
  const page = await context.newPage();
  /** As a device that comes for the first time. One that is known is back where it was. */
  const again = async () => {
    if (page.url().startsWith("http")) await page.evaluate(() => (localStorage.clear(), sessionStorage.clear()));
    await context.clearCookies();
    await page.goto("about:blank");
    await page.goto(await server.invite("?skip-setup=true"));
    await shown(page, ".xterm-screen").waitFor({ timeout: 20_000 });
  };
  const did = () => page.evaluate(() => (window as unknown as { did?: string[] }).did?.splice(0) ?? []);
  try {
    expect(await pressEverything(page, SCREENS, { again, did, touch: true })).toEqual([]);
  } finally {
    await server.end();
  }
});
