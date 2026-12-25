import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { runsAs } from "../helpers/shell";

const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true").first();
const box = (page: Page) => page.locator(sel.box).first();
const field = (page: Page) => page.locator(sel.boxText).first();
const call = (page: Page) => page.locator('[data-testid="call-box"]');
const terminal = ".xterm-helper-textarea";

/** Has a place to type of its own at the bottom, and remembers every height it was given. */
const AGENT = `
const heights = [];
let typed = "";
const draw = () => process.stdout.write("\\x1b[2J\\x1b[" + (process.stdout.rows - 1) + ";1Hsays> " + typed);
const size = () => { heights.push(process.stdout.rows); draw(); };
process.stdout.write("\\x1b[?1049h");
process.stdin.setRawMode(true).on("data", (data) => {
  if (String(data) !== "q") return (typed += String(data).replace(/[^a-z]/g, ""), draw());
  process.stdout.write("\\x1b[?1049l");
  console.log("heights: " + heights.join(" "));
  process.exit();
});
process.stdout.on("resize", size);
size();`;

const heightsOn = async (page: Page) => {
  await expectScreen(screen(page)).toContain("heights:");
  return page.evaluate(() => /heights: ([\d ]+)/.exec(window.__tronScreen!(document.querySelector<HTMLElement>("[data-pane-session]")!.dataset.paneSession!, 20))![1].trim().split(" ").map(Number));
};
const high = async (page: Page) => (await page.locator(".terminal-area").first().boundingBox())!.height;

test("the box makes room for a program with a place to type of its own, and is back when it ends", async ({ page }) => {
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  const before = await high(page);
  await field(page).fill(runsAs(test.info().outputDir, "claude", AGENT));
  await field(page).press("Enter");
  await expectScreen(screen(page)).toContain("says>");
  await expect(box(page)).toBeHidden();
  await expect(page.locator(terminal).first()).toBeFocused();
  expect(await high(page)).toBeGreaterThan(before + 60);
  // It stands below the edge now, and nothing can pull the window down to it.
  expect(await page.locator(".app").evaluate((el) => ((el.scrollTop = 50), el.scrollTop))).toBe(0);
  await page.keyboard.type("abc");
  await expectScreen(screen(page)).toContain("says> abc");

  // Called, it lies over the program, which keeps its size and its place to type in sight.
  await page.keyboard.press(keyOf("goToBox"));
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("d");
  await expect(field(page)).toHaveValue("d");
  await expectScreen(screen(page)).toContain("says> abc");
  await field(page).fill("");
  await page.keyboard.press("Escape");
  await expect(box(page)).toBeHidden();
  await page.keyboard.type("ef");
  await expectScreen(screen(page)).toContain("says> abcef");

  // With the mouse as well, and a click into the program sends it away.
  await call(page).click();
  await expect(field(page)).toBeFocused();
  await screen(page).click({ position: { x: 40, y: 200 } });
  await expect(box(page)).toBeHidden();

  await page.keyboard.type("q");
  await expect(box(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(call(page)).toHaveCount(0);
  // One size from the start, or a second one right after it on a slow computer. Never one for each time the box came.
  expect((await heightsOn(page)).length).toBeLessThan(3);
});

test("a box with something in it stays when the terminal is clicked", async ({ page }) => {
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  await field(page).fill(runsAs(test.info().outputDir, "vim", AGENT));
  await field(page).press("Enter");
  await expect(box(page)).toBeHidden();
  await page.keyboard.press(keyOf("goToBox"));
  await field(page).fill("half a thought");
  await screen(page).click({ position: { x: 40, y: 200 } });
  await page.keyboard.type("x");
  await expectScreen(screen(page)).toContain("says> x");
  await expect(field(page)).toHaveValue("half a thought");
  await expect(box(page)).toBeVisible();
});

test("somebody can put the box away for good, call it for a moment, and bring it back", async ({ page }) => {
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  const before = await high(page);
  await page.locator(sel.keyMenu).first().click();
  await page.locator('[data-testid="put-box-away"]').click();
  await expect(box(page)).toBeHidden();
  await expect(page.locator(terminal).first()).toBeFocused();
  expect(await high(page)).toBeGreaterThan(before + 60);

  await page.keyboard.press(keyOf("goToBox"));
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box(page)).toBeHidden();

  await page.keyboard.press(keyOf("togglePanelChrome"));
  await expect(field(page)).toBeFocused();
  await expect(call(page)).toHaveCount(0);
  await expect.poll(() => high(page)).toBe(before);
  // The same key goes to the terminal and back while the box stays where it is.
  await page.keyboard.press(keyOf("goToBox"));
  await expect(page.locator(terminal).first()).toBeFocused();
  await expect(box(page)).toBeVisible();
  await page.keyboard.press(keyOf("goToBox"));
  await expect(field(page)).toBeFocused();
});
