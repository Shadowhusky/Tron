import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { GitHub } from "../helpers/github";
import { startModel } from "../helpers/model";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { closeSettings, openSettings, useServer } from "../helpers/settings";
import { makeShop } from "../helpers/shop";
import { onWindows, removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** Somebody or an agent pushes, and Tron says how the checks on GitHub go. */

test.skip(onWindows, "GitHub's program is an .exe there, and a stand-in cannot be one");
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

let profile: string;
let agents: Agents;
let github: GitHub;
let shop: string;
let app: ElectronApplication;
let page: Page;
const pane = (on = page) => on.locator(sel.activeTab);
const box = () => pane().locator(sel.boxText);
const key = () => pane().locator(sel.key);
const screen = (on = page) => pane(on).locator(".xterm-screen:visible").first();
const card = (on = page) => pane(on).getByTestId("checks-card");
const branch = () => pane().getByTestId("pane-branch");
const git = (...args: string[]) => execFileSync("git", args, { cwd: shop, encoding: "utf8", env: { ...process.env, HOME: agents.home, GIT_CONFIG_NOSYSTEM: "1" }, stdio: ["ignore", "pipe", "ignore"] }).trim();
const PUSH = "git commit -qam 'Round once' && git push -q origin main";

test.beforeEach(async () => {
  profile = fs.realpathSync(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
  agents = new Agents(path.join(profile, "home"));
  github = new GitHub(agents);
  shop = makeShop(agents);
  git("remote", "add", "origin", "https://github.com/sam/shop.git");
  // What is there already came from somebody else. Git notes even a push to the plain address as one from here.
  git("--git-dir", path.join(agents.home, "github/sam/shop.git"), "fetch", "-q", shop, "main:main");
  git("fetch", "-q", "origin");
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark" }));
  app = await launchTron(profile, { ...agents.env, TRON_TEST_PACE: "0.03" });
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await goToShop();
});
test.afterEach(async () => {
  await look(page, "checks-last");
  await quitTron(app);
  removeFolder(profile);
});

async function goToShop() {
  await expectScreen(screen(), 15_000).toMatch(/\S/);
  await box().fill("cd Projects/shop");
  await box().press("Enter");
  await expect(branch()).toHaveText("main", { timeout: 15_000 });
}
async function run(line: string) {
  await box().fill(line);
  await box().press("Enter");
}
/** Another session in the same project, with Claude Code in it. */
async function startClaude() {
  await page.getByTestId("tab-create").click();
  await expect(page.locator(".session-row").nth(1)).toHaveAttribute("data-here");
  await goToShop();
  await run("claude");
  await expectScreen(screen(), 15_000).toMatch(/^❯ ?$/m);
}

test("checks that fail after a push are said where it was done, and the agent of the project gets them with the log", async () => {
  await startClaude();
  await page.locator(".session-open").first().click();
  expect(github.asked).toEqual([]);

  github.checks({ units: null, "app (windows-latest, 1)": null, "app (macos-latest, 4)": null });
  await run(PUSH);
  await expect(branch().locator(".spinner")).toBeVisible({ timeout: 15_000 });
  await expect(branch()).toHaveAttribute("title", /0 of 3 checks are through/);
  await expect(card()).toHaveCount(0);
  await look(page, "checks-run");

  github.checks({ units: "success", "app (windows-latest, 1)": "failure", "app (macos-latest, 4)": null });
  await expect(card()).toContainText("1 of 3 checks failed", { timeout: 15_000 });
  await expect(card()).toContainText("app (windows-latest, 1)");
  await expect(branch().locator(".dot")).toBeVisible();
  await expect(key()).toHaveText("Fix");
  await expectTidy(page, "checks that have failed");
  await look(page, "checks-failed");

  // Whoever has something else to do first types it.
  await box().fill("git status");
  await expect(key()).toHaveText("Run");
  await box().fill("");
  await box().press("Enter");
  await expect(page.getByText("Claude Code has it.")).toBeVisible({ timeout: 20_000 });
  await expect(card()).toHaveCount(0);
  await expect(branch().locator(".state-slot")).toHaveCount(0);
  await expect.poll(() => agents.asked()).toHaveLength(1);
  const [told] = agents.asked();
  expect(told).toMatch(/^1 of 3 checks failed on GitHub for what was pushed from here \(commit [0-9a-f]{7}\)\. Please find out why, and fix it\.\n\nWhat failed\n1\. app \(windows-latest, 1\)\n {3}Its log: .*1-app-windows-latest-1\.log\n/);
  expect(told).toContain("expected 954 to be 955");
  expect(fs.readFileSync(/Its log: (.*)/.exec(told)![1], "utf8")).toContain("rounds once");
  // It was handed on, so nobody hears of it again.
  await page.waitForTimeout(1_500);
  await expect(card()).toHaveCount(0);
  expect(new Set(github.asked.map(({ command, host }) => `${command} ${host}`))).toEqual(new Set(["api github.com"]));
});

test("without an agent the one that was used last in the project starts with it, right there", async () => {
  agents.keeps(shop, [["Look at the shop", "Done."]]);
  github.checks({ units: "failure" });
  await run(PUSH);
  await expect(key()).toHaveText("Fix", { timeout: 15_000 });
  await box().press("Enter");
  await expectScreen(screen(), 20_000).toContain("Claude Code v");
  expect(agents.starts).toHaveLength(1);
  const [{ name, args: [request, ...more], cwd }] = agents.starts;
  expect([name, cwd, more]).toEqual(["claude", shop, []]);
  expect(request).toMatch(/^The check failed on GitHub for what was pushed from here \(commit [0-9a-f]{7}\)\. What failed, and where the logs are, stands in .*what-failed\.txt\. Please find out why, and fix it\.$/);
  expect(fs.readFileSync(/stands in (.*\.txt)/.exec(request)![1], "utf8")).toContain("expected 954 to be 955");
  await expect(page.locator(".notice")).toHaveCount(0);
});

test("Tron's own agent takes it when a model is set up and nobody else is there", async () => {
  const heard: string[] = [];
  const model = await startModel(["qwen3-coder"], (asked) => (heard.push(asked), JSON.stringify({ tool: "final_answer", content: "It rounds once now." })));
  await useServer(page, model.address, "qwen3-coder");
  github.checks({ units: "failure", lint: "success" });
  await run(PUSH);
  await expect(key()).toHaveText("Fix", { timeout: 15_000 });
  await box().press("Enter");
  await expect.poll(() => heard.join("\n"), { timeout: 20_000 }).toContain("1 of 2 checks failed on GitHub for what was pushed from here");
  expect(heard.join("\n")).toContain("expected 954 to be 955");
  await expect(card()).toHaveCount(0);
  expect(agents.starts.filter(({ args }) => !args.includes("--version"))).toEqual([]);
  model.stop();
});

test("where an agent has the terminal, a notice says it, and one press hands it over", async () => {
  await run("claude");
  await expectScreen(screen(), 15_000).toMatch(/^❯ ?$/m);
  // What it does to files shows while it goes on.
  const count = pane().getByTestId("change-count");
  await expect(count).toHaveText("+2 −1");
  await screen().click();
  await page.keyboard.type("!echo more >> src/notes.md");
  await page.keyboard.press("Enter");
  await expect(count).toHaveText("+3 −1", { timeout: 15_000 });
  github.checks({ units: "failure" });
  await screen().click();
  await page.keyboard.type("!git commit -qam 'Round once' && git push -q origin main");
  await page.keyboard.press("Enter");
  const notice = page.locator(".notice", { hasText: "The check failed" });
  await expect(notice).toBeVisible({ timeout: 40_000 });
  await expect(count).toHaveText("+2");
  await expectTidy(page, "a notice about checks that have failed");
  await look(page, "checks-notice");
  await notice.getByRole("button", { name: "Fix" }).click();
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => agents.asked().at(-1)).toMatch(/^The check failed on GitHub for what was pushed from here/);
});

test("the branch says when all is well, and lists every check", async () => {
  await app.evaluate(({ shell }) => {
    (globalThis as { opened?: string[] }).opened = [];
    shell.openExternal = async (url) => void (globalThis as { opened?: string[] }).opened!.push(url);
  });
  github.checks({ units: null, lint: null });
  await run(PUSH);
  await expect(branch().locator(".spinner")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("tab-create").click();
  await expectScreen(screen(), 15_000).toMatch(/\S/);
  github.checks({ units: "success", lint: "success", "a check whose name is as long as names in big projects often are (ubuntu-22.04, node 22)": "success" });
  await expect(page.locator(".notice")).toContainText("All 3 checks passed", { timeout: 15_000 });
  await page.locator(".session-open").first().click();
  await expect(branch().locator(".state-slot svg")).toBeVisible();
  await expect(card()).toHaveCount(0);

  github.checks({ units: "failure", lint: "success", docs: "skipped", "a check whose name is as long as names in big projects often are (ubuntu-22.04, node 22)": null });
  // The answer from a moment ago still counts.
  await page.waitForTimeout(5_000);
  await branch().click();
  const list = page.getByRole("menu").getByRole("group", { name: "Checks on GitHub" });
  await expect(list).toContainText("3 of 4");
  // The box says what the list says.
  await expect(card()).toContainText("1 of 4 checks failed");
  await expect(list.getByRole("menuitem")).toHaveText([/^units/, /^a check whose name/, "1 passed", "1 skipped", "Have an agent fix it"]);
  await expect(list.getByRole("menuitemcheckbox")).toHaveText("Fix and push until they pass");
  await expectTidy(page, "the checks of a branch");
  await look(page, "checks-list");
  await list.getByRole("menuitem", { name: /^units/ }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened)).toEqual(["https://github.com/sam/shop/actions/runs/7/job/1"]);

  // Where nobody has signed in, the list says how.
  github.checks({}, { why: "signin" });
  await page.waitForTimeout(5_000);
  await branch().click();
  await expect(page.getByText("gh auth login")).toBeVisible();
  await expectTidy(page, "a branch without checks");
});

test("what has failed can start again, here or on GitHub, and the box follows", async () => {
  github.checks({ units: "failure", lint: "success", mac: "cancelled" });
  await run(PUSH);
  await expect(card()).toContainText("1 of 3 checks failed", { timeout: 15_000 });
  await branch().click();
  await expect(page.getByRole("menuitem", { name: "1 cancelled" })).toBeVisible();
  await expect(page.getByTestId("repeat-checks")).toHaveText("Run failed checks again");
  const starts = await page.getByRole("menuitem").evaluateAll((all) => all.map((item) => {
    const words = document.createRange();
    words.selectNodeContents([...item.children].find((el) => el.tagName === "SPAN" && !el.matches(".state-slot"))!);
    return words.getBoundingClientRect().left;
  }));
  expect(new Set(starts).size).toBe(1);
  await expectTidy(page, "checks that can start again");
  await look(page, "checks-again");
  await page.getByTestId("repeat-checks").click();
  await expect(card()).toHaveCount(0);
  await expect(branch().locator(".spinner")).toBeVisible({ timeout: 15_000 });
  expect(github.asked.map(({ what, method }) => `${method} ${what}`)).toContain("POST repos/sam/shop/actions/runs/7/rerun-failed-jobs");

  github.checks({ units: "failure", lint: "success" }, { round: 1 });
  await expect(card()).toContainText("1 of 2 checks failed", { timeout: 15_000 });
  github.checks({ units: null, lint: "success" }, { round: 2 });
  await expect(card()).toHaveCount(0, { timeout: 15_000 });
  // Nothing has failed, but that is no check mark yet.
  github.checks({ units: "cancelled", lint: "success" }, { round: 2 });
  await expect(branch().locator(".lucide-ban")).toBeVisible({ timeout: 15_000 });
  await branch().click();
  await expect(page.getByTestId("repeat-checks")).toHaveText("Run cancelled checks again");
  await expect(page.getByTestId("keep-fixing")).toHaveCount(0);
  await look(page, "checks-cancelled");
  await page.keyboard.press("Escape");
  github.checks({ units: "success", lint: "success" }, { round: 3 });
  await expect(branch().locator(".lucide-check")).toBeVisible({ timeout: 15_000 });
});

test("what has failed is still there when Tron starts again", async () => {
  github.checks({ units: "failure" });
  await run(PUSH);
  await expect(card()).toContainText("The check failed", { timeout: 15_000 });
  await quitTron(app);
  app = await launchTron(profile, { ...agents.env, TRON_TEST_PACE: "0.03" });
  page = await app.firstWindow();
  await expect(card()).toContainText("The check failed", { timeout: 20_000 });
  await expect(key()).toHaveText("Fix");
  await card().getByRole("button", { name: "Put it away" }).click();
  await expect(card()).toHaveCount(0);
});

test("what fails goes to the agent by itself until all is well, but never into something half typed", async () => {
  await startClaude();
  await page.locator(".session-open").first().click();
  github.checks({ units: "failure", lint: "success" });
  await run(PUSH);
  await expect(card()).toContainText("1 of 2 checks failed", { timeout: 15_000 });
  await pane().getByTestId("key-menu").click();
  await expectTidy(page, "the menu of the key when checks have failed");
  await look(page, "checks-keep-key");
  await page.getByTestId("key-option-keep").click();
  const told = /^1 of 2 checks failed on GitHub for what was pushed from here \(commit [0-9a-f]{7}\)\. Please find out why, fix it, and push the repair\./;
  await expect.poll(() => agents.asked().at(-1), { timeout: 15_000 }).toMatch(told);
  await expect(card()).toHaveCount(0);
  await expect(page.getByText("1 of 2 checks failed. Claude Code works on it.")).toBeVisible();
  const gap = await page.evaluate(() => document.querySelector(".workspace-tab[data-active] .box")!.getBoundingClientRect().top - document.querySelector(".toast")!.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThan(20);

  await branch().click();
  await expect(page.getByTestId("keep-fixing")).toHaveAttribute("aria-checked", "true");
  await expectTidy(page, "the checks of a branch that an agent looks after");
  await look(page, "checks-keep");
  await page.keyboard.press("Escape");

  await page.locator(".session-open").nth(1).click();
  await screen().click();
  await page.keyboard.type("and please also");
  await expectScreen(screen()).toContain("and please also");
  await page.locator(".session-open").first().click();
  const REPAIR = "git commit -q --allow-empty -m Repair && git push -q origin main";
  const before = agents.asked().length;
  await run(REPAIR);
  await expect(card()).toContainText("1 of 2 checks failed", { timeout: 15_000 });
  await page.waitForTimeout(6_000);
  expect(agents.asked()).toHaveLength(before);
  await page.locator(".session-open").nth(1).click();
  await screen().click();
  await page.keyboard.type(" tidy up\r");
  await expect.poll(() => agents.asked().slice(before), { timeout: 15_000 }).toEqual(["and please also tidy up", expect.stringMatching(told)]);

  await page.locator(".session-open").first().click();
  github.checks({ units: "success", lint: "success" });
  await run(REPAIR);
  await expect(branch().locator(".state-slot svg")).toBeVisible({ timeout: 15_000 });
  await branch().click();
  await expect(page.getByRole("menu").getByRole("group", { name: "Checks on GitHub" })).toContainText("2 passed");
  await expect(page.getByTestId("keep-fixing")).toHaveCount(0);
});

test("wanted before anything has failed, it starts an agent at the free prompt", async () => {
  github.checks({ units: null });
  await run(PUSH);
  await expect(branch().locator(".spinner")).toBeVisible({ timeout: 15_000 });
  await branch().click();
  const keep = page.getByTestId("keep-fixing");
  await keep.click();
  await expect(keep).toHaveAttribute("aria-checked", "true");
  await keep.click();
  await expect(keep).toHaveAttribute("aria-checked", "false");
  await keep.click();
  await expect(keep).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  expect(agents.starts.filter(({ args }) => !args.includes("--version"))).toEqual([]);
  github.checks({ units: "failure" });
  await expect.poll(() => agents.starts.filter(({ args }) => !args.includes("--version")).map(({ name, args }) => `${name} ${args[0]}`), { timeout: 20_000 }).toEqual([expect.stringMatching(/^claude The check failed on GitHub .* What failed, and where the logs are, stands in .*what-failed\.txt\. Please find out why, fix it, and push the repair\.$/)]);
  await expect(card()).toHaveCount(0);
});

test("on a phone the box says it too, and one tap hands it over", async ({ browser }) => {
  await run("claude");
  await expectScreen(screen(), 15_000).toMatch(/^❯ ?$/m);
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expect(pane(phone).locator(sel.box)).toBeVisible({ timeout: 20_000 });
    github.checks({ "app (windows-latest, 1)": "failure", units: "success" });
    await screen().click();
    await page.keyboard.type("!git commit -qam 'Round once' && git push -q origin main");
    await page.keyboard.press("Enter");
    await expect(card(phone)).toContainText("1 of 2 checks failed", { timeout: 40_000 });
    await expectTidy(phone, "checks that have failed, on a phone");
    await look(phone, "checks-phone");
    await card(phone).getByRole("button", { name: "Fix" }).tap();
    await expect(card(phone)).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(() => agents.asked().at(-1)).toMatch(/^1 of 2 checks failed on GitHub/);
    await expect(page.locator(".notice", { hasText: "checks failed" })).toHaveCount(0);
    await phone.context().close();
  });
});

test("nobody asks GitHub without a push, and never once it is turned off", async () => {
  await run("git commit -qam 'Round once'");
  await page.waitForTimeout(1_500);
  expect(github.asked).toEqual([]);
  await openSettings(page, "agent");
  await page.getByTestId("toggle-followChecks").click();
  await expectTidy(page, "the settings of the agent");
  await closeSettings(page);
  github.checks({ units: "failure" });
  await run("git push -q origin main");
  await page.waitForTimeout(3_000);
  expect(github.asked).toEqual([]);
  await expect(card()).toHaveCount(0);
});
