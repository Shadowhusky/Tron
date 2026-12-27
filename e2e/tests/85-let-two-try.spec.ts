import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** The same request for two agents, each in a copy of the project. Somebody compares them, and keeps one. */

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const REQUEST = "Round the totals once at the end, not per item";
const CART = `export function getTotals(cart) {
  const subtotal = round(sum(cart.items));
  const discount = round(subtotal * cart.discount);
  return { subtotal, discount, total: round(subtotal - discount) };
}
`;
const THEIRS = CART.replace("round(sum(cart.items))", "sum(cart.items)").replace("round(subtotal * cart.discount)", "subtotal * cart.discount");
const OTHERS = CART.replaceAll("round(", "roundMoney(");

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
  shop = path.join(agents.home, "Projects", "shop");
  fs.mkdirSync(path.join(shop, "src"), { recursive: true });
  fs.writeFileSync(path.join(shop, "src/cart.ts"), CART);
  fs.writeFileSync(path.join(shop, "src/invoice.ts"), "export const invoice = 1;\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...args], { cwd: shop });
  git("init", "-qb", "main");
  git("add", "-A");
  git("commit", "-qm", "A shop");
  // Somebody is in the middle of something.
  fs.writeFileSync(path.join(shop, "src/invoice.ts"), "export const invoice = 2;\n");
  fs.writeFileSync(path.join(shop, "src/notes.md"), "Not done yet\n");
  agents.turns({ [REQUEST]: [
    { says: "I look at the cart first." },
    { uses: ["Bash", { command: "npm test" }], got: "214 passed", takes: 7000 },
    { ends: "The totals were rounded per item. They are rounded once at the end now, and the discount is applied before that. All 214 tests pass." },
  ] });
  agents.writes({ claude: { "src/cart.ts": THEIRS }, codex: { "src/cart.ts": OTHERS, "src/money.ts": "export const roundMoney = (n) => Math.round(n * 100) / 100;\n" } });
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
  await expect(works.first()).toContainText("All 214 tests pass.");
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
