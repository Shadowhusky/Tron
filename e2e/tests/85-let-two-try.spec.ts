import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { keyOf } from "../helpers/keys";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { CART, makeShop, OTHERS, REQUEST, THEIRS } from "../helpers/shop";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** The same request for two agents, each in a copy of the project. Somebody compares them, and keeps one. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

let profile: string;
let agents: Agents;
let shop: string;
let app: ElectronApplication;
let page: Page;
const inShop = (name: string) => fs.readFileSync(path.join(shop, name), "utf8");
const pane = () => page.locator(sel.activeTab);
const box = () => pane().locator(sel.boxText);
const cards = () => pane().getByTestId("two-cards").getByRole("button");
const key = () => pane().locator(sel.key);

test.beforeEach(async () => {
  profile = fs.realpathSync(fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-")));
  agents = new Agents(path.join(profile, "home"));
  shop = makeShop(agents);
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark" }));
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  await expectScreen(pane().locator(".xterm-screen"), 15_000).toMatch(/\S/);
  await box().fill("cd Projects/shop");
  await box().press("Enter");
  await expect(pane().getByTestId("pane-branch")).toHaveText("main", { timeout: 15_000 });
});
test.afterEach(async () => {
  await look(page, "two-last");
  await quitTron(app);
  removeFolder(profile);
});

const askSearchForTwo = async () => {
  await page.keyboard.press(keyOf("commandPalette"));
  await expect(page.getByTestId("command-palette-input")).toBeFocused();
  await page.keyboard.type("two agents");
  await page.keyboard.press("Enter");
};
async function letTwoTry() {
  await pane().locator(sel.keyMenu).click();
  await page.locator(sel.keyOption("two")).click();
  await expect(key()).toHaveText("Let two try");
  await box().fill(REQUEST);
  await box().press("Enter");
}

test("two agents try the same in copies, and what one of them did comes back", async () => {
  await letTwoTry();
  await expect(cards()).toHaveCount(2);
  await expect(cards().first()).toContainText("Claude Code");
  // Nobody is taken away, and the box is free again.
  await expect(box()).toHaveValue("");
  await expect(page.locator(".session-name")).toHaveText(["shop", "Claude Code", "Codex"], { timeout: 30_000 });
  await expect(page.locator(".session-row").first()).toHaveAttribute("data-here");
  await expect(cards().first()).toContainText("I look at the cart first.", { timeout: 30_000 });
  await expectTidy(page, "two agents at work");
  await look(page, "two-work");
  expect(agents.starts.map(({ name, cwd }) => `${name} ${path.basename(cwd)}`).sort()).toEqual(["claude shop-copy", "codex shop-copy-2"]);

  await expect(key()).toHaveText("Compare", { timeout: 40_000 });
  await expect(cards().first()).toContainText("1 file +2 −2");
  await expect(cards().last()).toContainText("2 files +4 −3");
  await look(page, "two-done");
  expect(inShop("src/cart.ts")).toBe(CART);
  // Both began with everything there was, and only what they did themselves counts.
  for (const { cwd } of agents.starts) expect(fs.readFileSync(path.join(cwd, "src/invoice.ts"), "utf8") + fs.readFileSync(path.join(cwd, "src/notes.md"), "utf8")).toBe("export const invoice = 2;\nNot done yet\n");

  await box().press("Enter");
  const works = page.getByTestId("two-work");
  await expect(works).toHaveCount(2);
  await expect(works.first().locator(".two-said")).toContainText("All 214 tests pass.");
  await expect(works.first()).toContainText("const subtotal = sum(cart.items);");
  await expect(works.last()).toContainText("money.ts");
  await expect(pane().getByTestId("keep-which")).toContainText("Which one do you keep?");
  await expectTidy(page, "the work of two agents beside each other");
  await look(page, "two-compare");

  // Later is no answer yet.
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await expect(works).toHaveCount(0);
  await expect(key()).toHaveText("Compare");
  await key().click();
  await expect(works).toHaveCount(2);
  await page.waitForTimeout(600);
  await page.keyboard.press("1");
  await expect(works).toHaveCount(0, { timeout: 15_000 });
  await expect(cards()).toHaveCount(0);
  await expect(page.locator(".session-name")).toHaveText(["shop"]);
  expect(inShop("src/cart.ts")).toBe(THEIRS);
  expect(fs.existsSync(path.join(shop, "src/money.ts"))).toBe(false);
  expect(inShop("src/invoice.ts")).toBe("export const invoice = 2;\n");
  await look(page, "two-kept");

  // A wrong press costs nothing.
  await pane().getByTestId("pane-branch").click();
  await expect(page.getByRole("menuitem", { name: /^Codex: Round the totals/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".notice").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => inShop("src/cart.ts")).toBe(CART);
  expect(inShop("src/invoice.ts")).toBe("export const invoice = 2;\n");
});

test("a phone lets two try as well, compares them one at a time and decides", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const there = phone.locator(sel.activeTab);
    await expectScreen(there.locator(".xterm-screen"), 15_000).toMatch(/\S/);
    await expect(there.getByTestId("pane-branch").or(there.locator(".pane-detail")).first()).toBeVisible();
    await there.locator(sel.keyMenu).tap();
    await phone.locator(sel.keyOption("two")).tap();
    await there.locator(sel.boxText).fill(REQUEST);
    await there.locator(sel.key).tap();
    const both = there.getByTestId("two-cards").getByRole("button");
    await expect(both).toHaveCount(2);
    await expect(both.first()).toContainText("I look at the cart first.", { timeout: 40_000 });
    await expectTidy(phone, "two agents at work, seen from a phone");
    await look(phone, "two-phone-work");
    // They are in the app, where the computer sees the same.
    await expect(page.locator(".session-name")).toHaveText(["shop", "Claude Code", "Codex"]);
    await expect(cards()).toHaveCount(2);

    await expect(there.locator(sel.key)).toHaveText("Compare", { timeout: 40_000 });
    await expect(both.last()).toContainText("2 files +4 −3");
    await there.locator(sel.key).tap();
    const works = phone.getByTestId("two-work");
    await expect(works).toHaveCount(1);
    await expect(works).toContainText("const subtotal = sum(cart.items);");
    await expectTidy(phone, "the work of two agents, one at a time");
    await look(phone, "two-phone-compare");
    await phone.getByRole("tab", { name: "Codex" }).tap();
    await expect(works).toContainText("money.ts");
    await phone.waitForTimeout(600);
    await there.getByTestId("keep-which").getByRole("button", { name: /Codex/ }).tap();
    await expect(works).toHaveCount(0, { timeout: 15_000 });
    await expect(both).toHaveCount(0);
    expect(inShop("src/cart.ts")).toBe(OTHERS);
    expect(inShop("src/money.ts")).toContain("roundMoney");
    await expect(page.locator(".session-name")).toHaveText(["shop"]);
  });
});

test("whoever of the two asks something is answered from there, and a file that is in the way stops nothing else", async () => {
  agents.turns({ [REQUEST]: [{ uses: ["Bash", { command: "npm test" }], asks: true }, { ends: "Done with the totals." }] });
  await letTwoTry();
  await expect(cards().first()).toContainText("Needs you", { timeout: 30_000 });
  const question = pane().getByTestId("agent-choices");
  await expect(question).toContainText("Claude Code: Do you want to proceed?");
  await expect(question).toContainText("npm test");
  // What stands in the box needs no notice beside it.
  await expect(page.locator(".notice")).toHaveCount(0);
  await expectTidy(page, "a question of one of the two");
  await look(page, "two-asks");
  // Whoever types something is not interrupted.
  await box().fill("ls");
  await expect(question).toHaveCount(0);
  await box().fill("");
  await question.getByRole("button", { name: /^1\s*Yes/ }).click({ delay: 700 });
  await expect(question).toHaveCount(0);
  await expect(page.locator(".session-row[data-here] .session-name")).toHaveText("shop");
  await expect(key()).toHaveText("Compare", { timeout: 40_000 });
  await cards().first().click();
  await expect(page.locator(".session-row[data-here] .session-name")).toHaveText("Claude Code");
  await expectScreen(pane().locator(".xterm-screen"), 20_000).toContain("Done with the totals.");
  await page.locator(".session-open", { hasText: "shop" }).click();

  // Meanwhile somebody has changed the same lines here.
  const mine = CART.replace("round(sum(cart.items))", "ceil(sum(cart.items))");
  fs.writeFileSync(path.join(shop, "src/cart.ts"), mine);
  await key().click();
  await page.waitForTimeout(600);
  await page.keyboard.press("2");
  await expect(pane().getByTestId("keep-which").getByRole("alert")).toHaveText("Nothing was brought here. cart.ts was changed in both places.", { timeout: 15_000 });
  await expectTidy(page, "a file in the way of what is kept");
  await look(page, "two-blocked");
  expect(inShop("src/cart.ts")).toBe(mine);
  expect(fs.existsSync(path.join(shop, "src/money.ts"))).toBe(false);
  await expect(page.locator(".session-name")).toHaveText(["shop", "Claude Code", "Codex"]);
});

test("long names, long answers and many lines have their room in a window of any size", async () => {
  const long = "src/features/checkout/components/OrderSummaryWithVeryLongNameAndDiscounts.test.tsx";
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `export const price${i} = (value: number, options: { currency: string; precision: number }) => format(value * ${i}, options);\n`).join("");
  const parts = Array.from({ length: 9 }, (_, i) => `- Part ${i + 1} of the totals no longer rounds for itself`).join("\n");
  agents.turns({ [REQUEST]: [{ ends: `The totals are rounded **once** now.\n\n${parts}\n\nOne thing to decide: an order from before today keeps its old total.` }] });
  agents.writes({ claude: { "src/cart.ts": THEIRS, [long]: lines(60) }, codex: { "src/cart.ts": OTHERS, "src/money.ts": lines(90) } });
  await letTwoTry();
  await expect(key()).toHaveText("Compare", { timeout: 60_000 });
  const works = page.getByTestId("two-work");
  for (const [width, height, count] of [[1200, 800, 2], [800, 640, 1]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height]);
    await expectTidy(page, `two agents that are done, ${width} wide`);
    await key().click();
    await expect(works).toHaveCount(count);
    await expect(works.first().locator(".two-said li")).toHaveCount(9);
    await expectTidy(page, `their work, ${width} wide`);
    await look(page, `two-long-${width}`);
    // What is most important often stands at the end.
    const end = works.first().getByText("One thing to decide:");
    const all = works.first().getByRole("button", { name: "Show all of it" });
    await expect(end).not.toBeInViewport();
    await all.click();
    await expect(end).toBeInViewport();
    await expectTidy(page, `a whole answer, ${width} wide`);
    await works.first().getByRole("button", { name: "Show less" }).click();
    await expect(end).not.toBeInViewport();
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await expect(works).toHaveCount(0);
  }
});

test("the search leads there too, and where it cannot work it says why", async () => {
  await askSearchForTwo();
  await expect(key()).toHaveText("Let two try");
  await expect(box()).toBeFocused();
  await expect(box()).toHaveAccessibleName("Say what both should try");
  await box().fill("cd /");
  await pane().locator(sel.keyMenu).click();
  await page.locator(sel.keyOption("run")).click();
  await box().press("Enter");
  await expect(pane().getByTestId("pane-branch")).toHaveCount(0, { timeout: 15_000 });
  await askSearchForTwo();
  await expect(pane().getByText("Two agents need a project with Git and at least one commit.")).toBeVisible();
  await expect(box()).toBeFocused();
});

test("where only one agent is installed it tries twice, below the top of the project too, and one that is left can still be kept", async () => {
  for (const name of ["codex", "codex.cmd", "codex.cjs"]) fs.rmSync(path.join(agents.bin, name), { force: true });
  // The computer that runs the tests may have a real one.
  for (const file of [".zshrc", ".bashrc", ".bash_profile"]) fs.writeFileSync(path.join(agents.home, file), `PATH="$HOME/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n`);
  await box().fill("cd src");
  await box().press("Enter");
  await expectScreen(pane().locator(".xterm-screen")).toMatch(/shop[\\/]src/);
  agents.writes({ claude: { "cart.ts": THEIRS } });
  await letTwoTry();
  await expect(cards()).toHaveText([/^Claude Code 1/, /^Claude Code 2/]);
  await expect(page.locator(".session-name")).toHaveText(["src", "Claude Code 1", "Claude Code 2"], { timeout: 30_000 });
  await expect.poll(() => agents.starts.map(({ cwd }) => cwd.split(/[\\/]/).slice(-2).join("/")).sort(), { timeout: 20_000 }).toEqual(["shop-copy-2/src", "shop-copy/src"]);
  await page.locator(".session-row", { hasText: "Claude Code 2" }).hover();
  await page.locator(".session-row", { hasText: "Claude Code 2" }).locator(sel.sessionClose).click();
  const sure = page.getByRole("dialog").getByRole("button", { name: "Close" });
  await expect(sure.or(cards())).toHaveCount(1);
  if (await sure.isVisible()) await sure.click();
  await expect(cards()).toHaveCount(1);
  await expect(key()).toHaveText("Review", { timeout: 40_000 });
  await expectTidy(page, "one agent that is left");
  await key().click();
  await expect(page.getByTestId("two-work")).toHaveCount(1);
  await expect(pane().getByTestId("keep-which")).toContainText("Do you keep it?");
  await expectTidy(page, "the work of one that is left");
  await look(page, "two-one-left");
  await page.waitForTimeout(600);
  await page.keyboard.press("1");
  await expect(page.getByTestId("two-work")).toHaveCount(0, { timeout: 15_000 });
  expect(inShop("src/cart.ts")).toBe(THEIRS);
  await expect(cards()).toHaveCount(0);
  await expect(page.locator(".session-name")).toHaveText(["src"]);
  // What the closed ones had to say has gone with them.
  await expect(page.locator(".notice")).toHaveText([/^Claude Code 11 file brought back/]);
});

test("one that did not hear its request gets it again, once, and one at its limit is not done", async () => {
  agents.deafFor(4_000);
  agents.turns({ [REQUEST]: [{ says: "I look at the cart first." }, { limit: { kind: "five_hour", until: Date.now() + 3_600_000 } }] });
  await letTwoTry();
  await expect(cards().last()).toContainText("2 files +4 −3", { timeout: 60_000 });
  await expect(cards().first()).toContainText(/limit/i, { timeout: 30_000 });
  await look(page, "two-limit");
  await page.waitForTimeout(5_000);
  await expect(cards().first()).toContainText(/limit/i);
  await expect(key()).not.toHaveText("Compare");
  expect(agents.asked()).toEqual([REQUEST]);
});

test("one that asks something before it begins gets its request once that is answered", async () => {
  agents.asksFirst();
  await letTwoTry();
  await expect(cards().first()).toContainText("Needs you", { timeout: 30_000 });
  await expect(cards().last()).toContainText("2 files +4 −3", { timeout: 60_000 });
  await cards().first().click();
  await expectScreen(pane().locator(".xterm-screen")).toContain("Is this a project you created or one you trust?");
  await page.locator(".session-open", { hasText: "shop" }).click();
  // Nobody has to press at once.
  await page.waitForTimeout(3_000);
  expect(agents.asked()).toEqual([]);
  await cards().first().click();
  await pane().locator(".xterm-screen").click();
  await page.keyboard.press("Enter");
  await page.locator(".session-open", { hasText: "shop" }).click();
  await expect(key()).toHaveText("Compare", { timeout: 60_000 });
  expect(agents.asked()).toEqual([REQUEST]);
});

test("one that never listens says so, and whoever wants neither is rid of both", async () => {
  test.setTimeout(150_000);
  agents.deafFor(600_000);
  await letTwoTry();
  await expect(cards().first()).toContainText("Not ready, have a look", { timeout: 90_000 });
  await expect(cards().last()).toContainText("Not ready, have a look", { timeout: 30_000 });
  await expectTidy(page, "two agents that do not listen");
  await look(page, "two-stuck");
  await expect(key()).not.toHaveText("Compare");
});

test("after a restart one that was cut off does not count as finished, and neither has to be kept", async () => {
  test.setTimeout(180_000);
  agents.turns({ [REQUEST]: [{ says: "I look at the cart first." }, { uses: ["Bash", { command: "npm test" }], got: "214 passed", takes: 600_000 }, { ends: "Done." }] });
  await letTwoTry();
  await expect(cards().first()).toContainText("I look at the cart first.", { timeout: 40_000 });
  await expect(cards().last()).toContainText("2 files +4 −3", { timeout: 40_000 });
  await quitTron(app);
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  await expect(cards().first()).toContainText("Stopped before it had finished", { timeout: 60_000 });
  await expect(cards().last()).toContainText("2 files +4 −3", { timeout: 30_000 });
  await expectTidy(page, "one of two agents was cut off");
  await look(page, "two-cut");
  await expect(key()).toHaveText("Compare");
  await key().click();
  const works = page.getByTestId("two-work");
  await expect(works.first()).toContainText("Not finished");
  await expect(works.last()).not.toContainText("Not finished");
  // Nobody has looked at the two yet, so neither of them runs, and what they said can be read all the same.
  await expect(works.first().locator(".two-said")).toHaveText("I look at the cart first.");
  await expect(works.last().locator(".two-said")).toContainText("All eleven tests of the module pass on this machine.");
  expect(agents.starts).toHaveLength(2);
  await expectTidy(page, "the work of one that was cut off");
  await look(page, "two-cut-compare");
  await page.waitForTimeout(600);
  await pane().getByTestId("keep-which").getByRole("button", { name: "Neither" }).click();
  await expect(cards()).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator(".session-name")).toHaveText(["shop"]);
  expect(inShop("src/cart.ts")).toBe(CART);
  // Both copies are still there for whoever changes their mind.
  await pane().getByTestId("pane-branch").click();
  for (const name of ["Claude Code", "Codex"]) await expect(page.getByRole("menuitem", { name: new RegExp(`^${name}: Round the totals`) })).toBeVisible();
  const kept = () => JSON.parse(fs.readFileSync(path.join(profile, "changes/copies.json"), "utf8")) as { until?: number }[];
  await expect.poll(() => kept().map(({ until = 0 }) => Math.round((until - Date.now()) / 86_400_000))).toEqual([7, 7]);
});
