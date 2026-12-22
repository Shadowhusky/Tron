import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { count, onWindows, runsNode } from "../helpers/shell";

const PROMPT = /[❯%$#>]\s*$/;
const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true").first();
const box = (page: Page) => page.locator(sel.boxText);
const head = (page: Page) => page.locator(".pane-command");

async function run(page: Page, line: string) {
  await expectScreen(screen(page)).toMatch(PROMPT);
  await box(page).fill(line);
  await expect(page.locator(sel.key)).toHaveText("Run");
  await box(page).press("Enter");
}

/** The clipboard belongs to whoever runs the tests. */
const keepCopies = (page: Page) => page.evaluate(() => void Object.assign(navigator.clipboard, { writeText: async (text: string) => void Object.assign(window, { copied: text }) }));
const copied = (page: Page) => page.evaluate(() => (window as { copied?: string }).copied);

/** The middle of a row that begins with a text. */
async function rowWith(page: Page, text: string) {
  const at = (await screenText(screen(page))).split("\n").findIndex((line) => line.startsWith(text));
  expect(at, text).toBeGreaterThanOrEqual(0);
  const area = (await screen(page).boundingBox())!;
  const rows = await page.locator(".xterm").first().evaluate((el) => Math.round(el.querySelector(".xterm-screen")!.clientHeight / 18));
  return { x: 60, y: ((at + 0.5) * area.height) / rows };
}

test("while somebody reads back, the head names the command and leads to where it begins", async ({ page }) => {
  const command = onWindows ? "foreach ($n in 1..400) { $n }" : count(1, 400);
  await run(page, command);
  await expectScreen(screen(page)).toMatch(/^400$/m);
  await expect(page.locator('[data-testid="cwd-display"]')).toBeVisible();
  await expect(head(page)).toHaveCount(0);

  await screen(page).hover();
  await page.mouse.wheel(0, -2400);
  await expect(head(page)).toHaveText(command);
  await expect(page.locator('[data-testid="cwd-display"]')).toBeHidden();
  await head(page).click();
  await expectScreen(screen(page)).toMatch(/^1$/m);
  expect((await screenText(screen(page))).split("\n")[0]).toContain(command);
  // Its own row is on screen now, so the folder is back.
  await expect(head(page)).toHaveCount(0);

  await screen(page).hover();
  await page.mouse.wheel(0, 900);
  await expect(head(page)).toBeVisible();
  const down = page.getByRole("button", { name: "Go to the newest line" });
  await down.click();
  await expect(down).toHaveCount(0);
  await expect(head(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="cwd-display"]')).toBeVisible();
});

test("the menu copies what the command under it printed, and asks about it", async ({ page }) => {
  await keepCopies(page);
  await run(page, "echo alpha; echo beta");
  await expectScreen(screen(page)).toMatch(/^beta$/m);
  await run(page, runsNode(test.info().outputDir, 'console.log("gamma"); console.log("it broke"); process.exit(3);'));
  await expectScreen(screen(page)).toMatch(/^it broke$/m);
  await expectScreen(screen(page)).toMatch(PROMPT);

  await screen(page).click({ button: "right", position: await rowWith(page, "beta") });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("echo alpha; echo beta");
  await menu.getByRole("menuitem", { name: "Copy what it printed" }).click();
  expect((await copied(page))!.replace(/\r/g, "")).toBe("alpha\nbeta");

  await screen(page).click({ button: "right", position: await rowWith(page, "it broke") });
  await menu.getByRole("menuitem", { name: "Ask why it failed" }).click();
  await expect(box(page)).toHaveValue(/^Diagnose the failed command/);
  await expect(page.locator(sel.box)).toContainText("Exit 3");
  await expect(page.locator(sel.key)).toHaveText("Answer");

  // What somebody has selected is what they mean.
  const row = await rowWith(page, "alpha");
  await screen(page).dblclick({ position: { x: 20, y: row.y } });
  await screen(page).click({ button: "right", position: { x: 20, y: row.y } });
  await expect(menu).toContainText("Explain this");
  await expect(menu).not.toContainText("Copy what it printed");
});
