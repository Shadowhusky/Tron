import { test, expect, type Page } from "@playwright/test";
import { test as withApp } from "../fixtures/app";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectTidy } from "../helpers/tidy";
import { firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { asks } from "../helpers/shell";
import { TestServer } from "../helpers/server";

let server: TestServer;
test.beforeAll(async () => {
  server = await TestServer.start();
});
test.afterAll(() => server.end());
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const shown = (page: Page, selector: string) => page.locator(`${selector}:visible`).first();
const sessions = (page: Page) => page.getByRole("button", { name: "Sessions", exact: true }).first().click();

// The second is an iPhone Duo that is folded, with the bars of Safari taken off.
const PHONES = [["a phone", 390, 844], ["a folded phone", 382, 580]] as const;

for (const [name, width, height] of PHONES) {
  test(`the same room on every side on ${name}`, async ({ browser }, info) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto(server.url);
    await expect(page.getByTestId("sign-in-code")).toBeVisible();
    await expectTidy(page, "the front door");
    await page.goto(await server.invite("?skip-setup=true"));
    await expect(shown(page, ".xterm-screen")).toBeVisible({ timeout: 15_000 });
    await expectTidy(page, "the first screen");

    const text = shown(page, sel.boxText);
    await text.fill("why is the build slow on this machine and what can I do about it?");
    await expectTidy(page, "a request");
    await text.fill("");
    await shown(page, sel.keyMenu).click();
    await expectTidy(page, "the menu of the key");
    await page.keyboard.press("Escape");

    for (const question of ["Password: ", "Your name: "]) {
      await text.fill(asks(info.outputDir, question, "\r"));
      await shown(page, sel.key).click();
      const field = shown(page, question === "Password: " ? '[data-testid="box-secret"]' : sel.boxText);
      await expect(shown(page, sel.box)).toContainText(question === "Password: " ? "Only node gets what you type here" : "Answer node, or ask about it");
      await expectTidy(page, `a program that asks “${question}”`);
      await field.fill("kestrel");
      await expect(shown(page, sel.key)).toHaveText("Send");
      await expectTidy(page, `the answer to “${question}”`);
      await shown(page, sel.key).click();
      await expect(shown(page, sel.key)).toHaveText("");
    }

    const id = await firstSession(page);
    const agent = (state: object) =>
      page.evaluate(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ([id, state]) => (window as any).__agentStore.updateState(id, { ...(state as object), permissionResolve: () => {} }),
        [id, state] as const,
      );
    const steps = [
      { step: "separator", output: "Clean up and push it" },
      { step: "executed", output: "git status\n---\nnothing to commit", payload: { tool: "execute_command", command: "git status" } },
      { step: "done", output: "It is **clean**.\n\n```sh\ngit push --force origin main && echo a line that is too long for a phone\n```\n\n- One\n- Two" },
    ];
    await agent({ agentThread: steps, isOverlayVisible: true });
    await expectTidy(page, "the conversation");
    await agent({ isAgentRunning: true, pendingCommand: "rm -rf ./build && git push --force origin main", pendingKind: "command" });
    await expectTidy(page, "a question");
    await agent({ agentThread: [], isAgentRunning: false, pendingCommand: null, isOverlayVisible: false });
    await page.evaluate(() => void window.dispatchEvent(new Event("tron:openCommandPalette")));
    await expect(page.getByTestId("command-palette-input")).toBeFocused();
    await expectTidy(page, "the search");
    await page.keyboard.press("Escape");

    await sessions(page);
    await expectTidy(page, "the sessions");
    await shown(page, sel.connectMachine).click();
    await expectTidy(page, "connecting a machine");
    await page.locator(sel.remoteAddress).fill("http://127.0.0.1:9");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Could not reach Tron there.")).toBeVisible();
    await expectTidy(page, "a machine that did not answer");
    await page.locator(sel.remoteAddress).fill(server.url);
    await page.keyboard.press("Enter");
    await expect(shown(page, sel.connectPage).getByLabel("Code", { exact: true })).toBeVisible();
    await expectTidy(page, "a machine that asks for a code");
    await page.getByRole("button", { name: "Back", exact: true }).click();

    await sessions(page);
    await shown(page, sel.tabSettings).click();
    await expect(page.locator(sel.settingsPane)).toBeVisible();
    await expectTidy(page, "the settings");
    for (const section of ["models", "agent", "appearance", "remote-access", "shortcuts", "storage"]) {
      await shown(page, sel.settingsNav(section)).click();
      await expectTidy(page, `the settings, ${section}`);
      if (section === "remote-access") {
        await page.getByTestId("add-device-open").click();
        await expect(page.getByTestId("add-device-code")).toHaveText(/\S/);
        await expectTidy(page, "adding a device");
        await expect(page.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
        await page.getByRole("button", { name: "Done" }).click();
      }
      await shown(page, ".settings-up").click();
    }
    await context.close();
  });
}

for (const [name, width, height] of PHONES) {
  withApp(`the terminals of the app on ${name}`, async ({ page: app, browser }) => {
    await app.getByTestId("tab-create").click();
    await servingFromApp(app, async (url, ipc) => {
      const page = await signedInBrowser(browser, url, ipc, { viewport: { width, height }, hasTouch: true, isMobile: true });
      await expect(shown(page, ".xterm-screen")).toBeVisible({ timeout: 15_000 });
      const row = shown(page, ".session-row[data-elsewhere]");
      await expect(row).toBeVisible();
      await expectTidy(page, "the sessions with a terminal of the app");
      await row.locator(".session-open").click();
      await expect(page.locator(".session-row[data-elsewhere]")).toHaveCount(0);
      await expectTidy(page, "a terminal of the app, open");
    });
  });
}
