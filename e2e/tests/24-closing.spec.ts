import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { sel } from "../helpers/selectors";
import { setVariable } from "../helpers/shell";
import { runsIn } from "../helpers/terminal";

const [CLOSE, BACK, SPLIT] = [keyOf("closeTab"), keyOf("bringBack"), keyOf("splitHorizontal")];

const activeId = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLElement>(".workspace-tab[data-active] [data-pane-session]:not([data-resting])")!.dataset.paneSession!);
const ask = (page: Page, channel: string, id: string) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(([channel, id]) => (window as any).electron.ipcRenderer.invoke(channel, id), [channel, id]);
const printed = async (page: Page) => (await ask(page, "terminal.getHistory", await activeId(page))) as string;

/** The last lines a terminal holds, also those above the screen. */
const drawn = async (page: Page) => page.evaluate((id) => window.__tronScreen?.(id, 200) ?? "", await activeId(page));

const run = async (page: Page, command: string) => {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
};
const sessions = (page: Page) => page.locator(sel.session);
const panes = (page: Page) => page.locator(".xterm-screen").locator("visible=true");

test.beforeEach(async ({ page }) => {
  await panes(page).click();
  await page.locator(sel.tabCreate).click();
  await expect(sessions(page)).toHaveCount(2);
  await panes(page).click();
});

test("a session comes back with the program that runs in it", async ({ page }) => {
  await run(page, "sleep 300");
  const sleeps = async () => runsIn(page, await activeId(page), "sleep");
  await expect.poll(sleeps).toBe(true);

  await page.keyboard.press(CLOSE);
  const question = page.getByRole("dialog");
  await expect(question).toContainText(/sleep( 300)? is still running\./);
  await question.getByRole("button", { name: "Close" }).click();
  await expect(sessions(page)).toHaveCount(1);

  await page.getByRole("button", { name: "Bring back" }).click();
  await expect(sessions(page)).toHaveCount(2);
  expect(await sleeps()).toBe(true);
  await page.keyboard.press("Control+C");
  await expect.poll(sleeps).toBe(false);
  await run(page, "echo still-$((1+1))");
  await expect.poll(() => printed(page)).toContain("still-2");
});

test("an idle pane closes without a question and returns to its place", async ({ page }) => {
  await page.keyboard.press(SPLIT);
  await expect(panes(page)).toHaveCount(2);
  await expect.poll(() => drawn(page)).toMatch(/[❯%$#>]\s*$/);
  await run(page, setVariable("SIDE", "right"));
  const id = await activeId(page);

  await page.keyboard.press(CLOSE);
  await expect(panes(page)).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.keyboard.press(BACK);
  await expect(panes(page)).toHaveCount(2);
  expect(await activeId(page)).toBe(id);
  await run(page, "echo on-the-$SIDE");
  await expect.poll(() => printed(page)).toContain("on-the-right");
});

test("a session that has ended comes back with what it showed", async ({ page }) => {
  await run(page, "echo remember-$((40+2))");
  await expect.poll(() => printed(page)).toContain("remember-42");
  const id = await activeId(page);
  // Until the prompt is back the command still runs, and closing asks first.
  await expect.poll(() => ask(page, "terminal.atPrompt", id)).toBe(true);

  await page.keyboard.press(CLOSE);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect.poll(() => ask(page, "terminal.sessionExists", id)).toBe(false);

  await page.keyboard.press(BACK);
  await expect(sessions(page)).toHaveCount(2);
  await expect.poll(() => printed(page)).toContain("remember-42");

  // Its new shell goes on below.
  await panes(page).click();
  await run(page, "echo go-on-$((40+3))");
  await expect.poll(() => drawn(page)).toMatch(/remember-42[^]*go-on-43/);
});

test("a session that has just started does not take the keyboard from a newer one", async ({ page }) => {
  await page.locator(sel.tabCreate).click();
  await expect(sessions(page)).toHaveCount(3);
  await page.keyboard.press(SPLIT);
  await expect(panes(page)).toHaveCount(2);
  const id = await activeId(page);
  const taken = await page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const seen: string[] = [];
        document.addEventListener("focusin", (e) => seen.push((e.target as HTMLElement).closest<HTMLElement>("[data-pane-session]")?.dataset.paneSession ?? "elsewhere"));
        setTimeout(() => done(seen), 700);
      }),
  );
  expect(taken.filter((to) => to !== id)).toEqual([]);
});
