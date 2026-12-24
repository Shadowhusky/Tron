import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { countOnScreen, expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows, print, programsAt, removeFolder } from "../helpers/shell";

/** An update, a crash or a restart of the computer ends every program. Agents go on with their conversation. */

const ID = expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;

const configured = (more = {}) =>
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal", ...more,
  }));

test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  configured();
  agents = new Agents(path.join(profile, "home"));
  await open();
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});

const screen = () => page.locator(".xterm-screen:visible").first();
const names = () => page.locator(".session-open");
/** What the empty box says. */
const hint = () => page.locator(".composer-hint").locator("visible=true");
const args = () => agents.starts.map(({ name, args }) => [name, ...args]);

async function open() {
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(screen(), 15_000).toMatch(/\S/);
}
async function restart() {
  await quitTron(app);
  await open();
}
async function run(line: string) {
  await screen().click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}
/** Starts an agent with this line and says something to it. */
async function talk(line: string, words: string, about = words) {
  await run(line);
  await expectScreen(screen()).toMatch(/^❯ ?$/m);
  await run(words);
  await expectScreen(screen()).toContain(`I looked into this: ${about}`);
}
/** Ends the agent, and the shell answers again. */
async function leave(how: () => Promise<void>) {
  await how();
  // Windows throws away what is typed before the program has ended.
  await page.waitForTimeout(1000);
  await run("echo over-$((40+2))");
  await expectScreen(screen()).toContain("over-42");
}
/** Nothing starts in this time that has not started yet. */
async function nothingMore(count: number) {
  await page.waitForTimeout(3000);
  expect(args()).toHaveLength(count);
}

test("Claude Code goes on with its conversation and the options it had, each time", async () => {
  await talk("claude --model opus --verbose", "fix the login");
  for (const starts of [2, 3]) {
    await quitTron(app);
    // It has had the time to put its things away, and its terminal to say something in.
    if (!onWindows) expect(agents.ends).toBe(starts - 1);
    await open();
    await expect.poll(args).toHaveLength(starts);
    expect(args().at(-1)).toEqual(["claude", "--model", "opus", "--verbose", "--resume", ID]);
    await expectScreen(screen()).toMatch(/--resume [\s\S]*I looked into this: fix the login[\s\S]*^❯ ?$/m);
  }
  expect(args()[1]).toEqual(args()[2]);
  // The copy that was there before, and the one it has drawn since. Older ones are gone.
  if (!onWindows) expect(await countOnScreen(screen(), "I looked into this: fix the login")).toBe(2);
});

test("it waits until somebody opens its session, which has its name all the time", async () => {
  await talk("claude", "fix the login");
  await page.getByTestId("tab-create").click();
  await expect(names()).toHaveCount(2);
  await expectScreen(screen()).not.toContain("Claude Code");
  await talk("claude --model opus", "write the docs");
  await expect(names()).toHaveText(["fix the login", "write the docs"]);

  await restart();
  await expect(names()).toHaveText(["fix the login", "write the docs"]);
  await expect.poll(args).toHaveLength(3);
  expect(args()[2]).toEqual(["claude", "--model", "opus", "--resume", ID]);
  await nothingMore(3);
  await names().first().click();
  await expect.poll(args).toHaveLength(4);
  expect(args()[3]).toEqual(["claude", "--resume", ID]);
  await expectScreen(screen()).toMatch(/--resume [\s\S]*I looked into this: fix the login/);
  await expect(names()).toHaveText(["fix the login", "write the docs"]);
});

test("a crash changes nothing about that", async () => {
  await talk("claude", "fix the login");
  await page.waitForTimeout(2500);
  const program = app.process();
  program.kill("SIGKILL");
  await once(program, "exit");
  // Windows clears away after a program that has crashed, and until then another copy takes it for a running one.
  if (onWindows) await new Promise((done) => setTimeout(done, 2000));
  await open();
  await expect.poll(args).toHaveLength(2);
  expect(args()[1]).toEqual(["claude", "--resume", ID]);
  await expectScreen(screen()).toMatch(/--resume [\s\S]*I looked into this: fix the login/);
  // A program can hang on to a terminal that is gone, and two of them would write to one conversation.
  expect(programsAt(path.basename(profile)).split("\n").filter((line) => line.includes("claude.cjs"))).toHaveLength(1);
});

test("it is the conversation that was open last, and one without a word begins anew", async () => {
  await talk("claude", "fix the login");
  await run("/clear");
  await expectScreen(screen()).toContain("A new conversation");
  await restart();
  await expect.poll(args).toHaveLength(2);
  expect(args()[1]).toEqual(["claude"]);
  await expectScreen(screen()).toMatch(/^❯ ?$/m);
  await run("write the docs");
  await expectScreen(screen()).toContain("I looked into this: write the docs");
  await restart();
  await expect.poll(args).toHaveLength(3);
  await expectScreen(screen()).toMatch(/--resume [\s\S]*I looked into this: write the docs/);
});

test("what somebody has ended stays ended", async () => {
  await talk("claude", "fix the login");
  await leave(() => page.keyboard.press("Control+c"));
  await restart();
  await nothingMore(1);
});

test("where somebody does not want that, the box offers it", async () => {
  await talk("claude", "fix the login");
  configured({ aiBehavior: { agentsComeBack: false } });
  await restart();
  await expect(hint()).toContainText("claude --resume");
  await expect(names()).toHaveText(["fix the login"]);
  await nothingMore(1);
  await page.locator(sel.boxText).press("Tab");
  await page.keyboard.press("Enter");
  await expect.poll(args).toHaveLength(2);
  expect(args()[1]).toEqual(["claude", "--resume", ID]);
});

test("whatever else was running is offered too, until something else runs", async () => {
  await run("sleep 61");
  await page.waitForTimeout(1500);
  await restart();
  await expect(hint()).toContainText("sleep 61");
  await expect(page.locator(sel.boxText)).toHaveAccessibleName("Go on with sleep 61?");
  await restart();
  await expect(hint()).toContainText("sleep 61");
  await run("echo over-$((40+2))");
  await expectScreen(screen()).toContain("over-42");
  await expect(hint()).toContainText("Type a command");
  await restart();
  await expect(hint()).toContainText("Type a command");
});

test("Codex says itself how it comes back, and that it does not any more", async () => {
  await talk("codex --model gpt", "fix the login");
  await restart();
  await expect.poll(args).toHaveLength(2);
  expect(args()[1]).toEqual(["codex", "resume", ID]);
  await expectScreen(screen()).toContain("Going on with");
  await leave(() => run("/quit"));
  await restart();
  await nothingMore(2);
});

test("a program that Tron does not know is offered in the box, with exactly the words it left", async () => {
  const words = onWindows ? ["--open", "it's a file.txt", "$(hacked)"] : ["--open", `it's $(touch hacked) & "done" \`*\`.txt`, "", "~", "日本 !!"];
  const folder = path.join(agents.home, "my work");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(agents.home, "words.json"), JSON.stringify(words));
  await run(`cd "my work"`);
  await run("editor");
  await expectScreen(screen()).toContain("EDITOR open: []");
  await page.waitForTimeout(1500);
  await restart();
  const box = page.locator(sel.boxText);
  await expect(hint()).toContainText("--open");
  await expect(box).toHaveAccessibleName(/^Go on with .*editor.* --open/);
  await nothingMore(1);
  await box.press("Tab");
  await expect(box).toHaveValue(/editor.*--open/);
  await page.keyboard.press("Enter");
  await expect.poll(args).toHaveLength(2);
  expect(agents.starts[1]).toEqual({ name: "editor", args: words, cwd: fs.realpathSync(folder) });
  expect(fs.readdirSync(folder)).toEqual([]);
});

test("text that only looks like such a program leaves nothing", async () => {
  const words = [path.join(agents.bin, "codex"), "resume", "11111111-2222-4333-8444-555555555555"].map((word) => Buffer.from(word).toString("base64"));
  fs.writeFileSync(path.join(agents.home, "log.txt"), `\x1b]7577;pid=${process.pid}:time=${Math.floor(Date.now() / 1000)}:argv=${words}:mac=${"0".repeat(64)}\x07shown`);
  await run(print("log.txt"));
  await expectScreen(screen()).toMatch(/^shown/m);
  await run("sleep 60");
  await page.waitForTimeout(2000);
  await restart();
  await nothingMore(0);
  await expect(hint()).not.toContainText("resume");
});

test("a session that was closed comes back with its agent", async () => {
  await talk("claude", "fix the login");
  await page.waitForTimeout(3000);
  await page.getByTestId("tab-create").click();
  await expect(names()).toHaveCount(2);
  await names().first().hover();
  await page.locator(".session-row").first().getByRole("button", { name: /^Close/ }).click();
  await expect(names()).toHaveCount(1);
  // After ten seconds its programs are gone.
  await page.waitForTimeout(12_000);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+t" : "Control+Shift+Z");
  await expect.poll(args).toHaveLength(2);
  expect(args()[1]).toEqual(["claude", "--resume", ID]);
});

test("after an update from an older Tron, which has not noted what ran, the screen tells", async () => {
  await talk("claude", "fix the login page");
  await quitTron(app);
  fs.rmSync(path.join(profile, "comebacks.json"));
  await open();
  await expect.poll(args).toHaveLength(2);
  expect(args()[1]).toEqual(["claude", "--resume", ID]);
});
