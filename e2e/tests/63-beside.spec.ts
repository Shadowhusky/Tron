import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { isAgentRequest, startModel } from "../helpers/model";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer as chooseServer } from "../helpers/settings";
import { onWindows, runsNode } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";

/** What runs in the terminal goes on while Tron's own agent works. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

let model: Awaited<ReturnType<typeof startModel>> | undefined;
test.afterEach(() => model?.stop());

/** Tells when it starts, and what is typed into it. */
const server = (name: string) => runsNode(test.info().outputDir, `
console.log("${name} ready on http://localhost:" + (4000 + process.pid % 1000));
process.stdin.on("data", (line) => console.log("${name} heard " + String(line).trim()));`);

const screen = (page: Page) => page.locator(".xterm-screen:visible").first();
const names = (page: Page) => page.locator(".session-open");
const question = (page: Page) => page.locator(sel.approval);

async function run(page: Page, line: string) {
  await screen(page).click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}
/** The agent does these one after the other. `heard` is the last request that the model got. */
async function follow(page: Page, actions: object[]) {
  const told = { heard: "", turn: 0 };
  model = await startModel(["works-beside"], (asked) => {
    if (!isAgentRequest(asked)) return "Servers";
    told.heard = asked;
    return JSON.stringify(actions[Math.min(told.turn++, actions.length - 1)]);
  });
  await chooseServer(page, model.address, "works-beside");
  return told;
}
async function answer(page: Page, title: string | RegExp, how: "allow" | "deny" = "allow") {
  await expect(question(page).getByRole("heading")).toHaveText(title, { timeout: 15_000 });
  // A press that comes before anybody can have read it does not count.
  await page.waitForTimeout(600);
  await question(page).getByTestId(`approval-${how}`).click();
}
const ITS_OWN = "Run this in a terminal of its own?";
const DONE = { tool: "final_answer", content: "All of it is done." };

test("a server goes on, and the agent runs its commands beside it", async ({ page }) => {
  const told = await follow(page, [
    { tool: "execute_command", command: "echo beside-$((40+2))" },
    { tool: "read_terminal", terminal: 1 },
    { tool: "send_text", terminal: 1, text: "again\\r", description: "Reload" },
    { tool: "execute_command", command: "echo still-$((40+3))" },
    DONE,
  ]);
  await run(page, server("web"));
  await expectScreen(screen(page)).toContain("web ready on");
  const conversation = await submit(page, "Check the tests while the server runs.");
  await answer(page, ITS_OWN);
  await expect(names(page)).toHaveCount(2);
  await expect(names(page).nth(1)).toHaveText("Agent’s terminal");
  await expect(page.locator(".session-row").nth(1)).toHaveAttribute("data-pane", "true");
  await answer(page, /^Type this into “.+”\?$/);
  await expectScreen(screen(page)).toContain("web heard again");
  await answer(page, ITS_OWN);
  await expect(conversation).toContainText("All of it is done.");
  await expect(conversation).toContainText("Working beside");
  // Its terminal is gone, and nothing was typed or stopped in the other one.
  await expect(names(page)).toHaveCount(1);
  const shown = await screenText(screen(page));
  expect(shown.match(/web ready on/g)).toHaveLength(1);
  expect(shown).not.toMatch(/\^C|beside-42/);
  for (const text of ["beside-42", "still-43", "[Terminal 1 shows]"]) expect(told.heard).toContain(text);
  await run(page, "and-you");
  await expectScreen(screen(page)).toContain("web heard and-you");
});

test("so it does on another device, for a session of the app", async ({ page, browser }) => {
  const told = await follow(page, [{ tool: "execute_command", command: "echo beside-$((40+2))" }, DONE]);
  await run(page, server("web"));
  await expectScreen(screen(page)).toContain("web ready on");
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 1000, height: 800 } });
    await phone.locator(".session-row[data-elsewhere] .session-open").click({ timeout: 15_000 });
    await expectScreen(screen(phone), 15_000).toContain("web ready on");
    const conversation = await submit(phone, "Check the tests while the server runs.");
    await answer(phone, ITS_OWN);
    await expect(conversation).toContainText("All of it is done.", { timeout: 20_000 });
    expect(told.heard).toContain("beside-42");
    expect(await screenText(screen(page))).not.toMatch(/\^C|beside-42/);
    await phone.context().close();
  });
});

test("a second server gets a terminal that stays, and the next request knows of it", async ({ page }) => {
  // The helper names its file after the length of the program.
  const [web, api] = [server("web"), server("second")];
  const told = await follow(page, [
    { tool: "run_in_terminal", command: web },
    { tool: "run_in_terminal", command: api },
    { tool: "execute_command", command: "echo third-$((40+2))" },
    DONE,
    { tool: "read_terminal", terminal: 2 },
    DONE,
  ]);
  const conversation = await submit(page, "Start both servers.");
  await answer(page, "Run this command?");
  await expectScreen(screen(page)).toContain("web ready on");
  await answer(page, ITS_OWN);
  await expect(names(page)).toHaveCount(2);
  await expect(names(page).nth(1)).not.toHaveText("Agent’s terminal");
  await answer(page, ITS_OWN);
  await expect(conversation).toContainText("All of it is done.");
  expect(told.heard).toContain("third-42");
  await expect(names(page)).toHaveCount(2);
  await names(page).nth(1).click();
  await expectScreen(screen(page)).toContain("second ready on");
  await names(page).first().click();

  await submit(page, "How is the second one?");
  await expect.poll(() => told.turn, { timeout: 15_000 }).toBe(6);
  expect(told.heard).toMatch(/OTHER TERMINALS[^]*Terminal 2: [^]*\[Terminal 2 shows\][^]*second ready on/);
});

test("the same command starts the server again, once somebody has allowed its end", async ({ page }) => {
  const web = server("web");
  const again = { tool: "run_in_terminal", command: web };
  const told = await follow(page, [again, DONE, again, DONE]);
  await run(page, web);
  await expectScreen(screen(page)).toContain("web ready on");
  const conversation = await submit(page, "Start the server again.");
  await answer(page, "Stop this program?", "deny");
  await expect(conversation).toContainText("All of it is done.");
  expect(told.heard).toContain("User DENIED this command");
  await run(page, "are-you-there");
  await expectScreen(screen(page)).toContain("web heard are-you-there");

  await submit(page, "Now really start the server again.");
  await answer(page, "Stop this program?");
  await answer(page, "Run this command?");
  await expect.poll(async () => (await screenText(screen(page))).match(/web ready on/g)?.length, { timeout: 15_000 }).toBe(2);
  await expect(names(page)).toHaveCount(1);
});

test("Stop ends the command of the agent, and nothing else", async ({ page }) => {
  const sleeps = onWindows ? "Start-Sleep 60" : "sleep 60";
  const told = await follow(page, [{ tool: "execute_command", command: `${sleeps}; echo never-$((40+2))` }, DONE]);
  const stop = async () => {
    await expect(page.locator(sel.key).locator("visible=true")).toHaveText("Stop", { timeout: 15_000 });
    await page.waitForTimeout(1000);
    await page.locator(sel.key).locator("visible=true").click();
  };
  await submit(page, "Wait a minute.");
  await answer(page, "Run this command?");
  await expectScreen(screen(page)).toContain("never-");
  await stop();
  await run(page, "echo here-$((40+2))");
  await expectScreen(screen(page), 10_000).toContain("here-42");

  await run(page, server("web"));
  await expectScreen(screen(page)).toContain("web ready on");
  told.turn = 0;
  await submit(page, "Wait another minute.");
  await answer(page, ITS_OWN);
  await expect(names(page)).toHaveCount(2);
  await stop();
  await expect(names(page)).toHaveCount(1, { timeout: 15_000 });
  await run(page, "still-there");
  await expectScreen(screen(page)).toContain("web heard still-there");
  expect(await screenText(screen(page))).not.toContain("never-42");
});

test("on a server the terminal beside is on the same machine, in the same folder", async ({ page }) => {
  test.skip(onWindows, "The other computer runs on this one, and its shell needs a Unix.");
  const machine = await startMachine("$ ", undefined, true);
  try {
    machine.write("deep/er/notes.txt", "far away");
    const told = await follow(page, [{ tool: "execute_command", command: "cat notes.txt" }, DONE]);
    await connectTo(page, machine.address);
    await expectScreen(screen(page), 15_000).toMatch(/ \$ $/m);
    await run(page, "cd deep/er; sleep 100");
    await page.waitForTimeout(500);
    const conversation = await submit(page, "What do the notes say?");
    await answer(page, /^Run this on .+, in a terminal of its own\?$/);
    await expect(conversation).toContainText("All of it is done.", { timeout: 20_000 });
    expect(told.heard).toContain("far away");
    await expect.poll(() => machine.leftThere().length, { timeout: 10_000 }).toBe(1);
  } finally {
    await machine.stop();
  }
});
