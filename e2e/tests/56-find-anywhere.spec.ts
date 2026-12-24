import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { startModel } from "../helpers/model";
import { expectScreen, firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";
import { count } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";

/** What a session printed and what was said in it is found from anywhere, and a press leads to the place itself. */

const isMac = process.platform === "darwin";
const FIND = isMac ? "Meta+f" : "Control+Shift+F";
const SESSIONS = isMac ? "Meta+Shift+P" : "Control+Shift+G";
const shown = (page: Page, selector: string) => page.locator(selector).locator("visible=true");
const screen = (page: Page) => shown(page, ".xterm-screen");
const bar = (page: Page) => shown(page, '[data-testid="find"]');
const field = (page: Page) => bar(page).getByRole("textbox");

const PARAGRAPHS = Array.from({ length: 40 }, (_, i) => `Part ${i + 1} is about something else, and goes on for a while so that it fills the sheet.`);
/** The bird's name changes its look in the middle. */
const ANSWER = ["The **king**fisher nests in the bank.", ...PARAGRAPHS, "A kingfisher dives for fish.", ...PARAGRAPHS, "Ask me about the KINGFISHER again."].join("\n\n");

/** The text that is marked as the one somebody is at, and whether it can be seen. */
const markedNow = (page: Page) =>
  page.evaluate(() => {
    const [range] = [...((CSS.highlights.get("found-now") ?? []) as Iterable<Range>)];
    if (!range) return null;
    const [place, view] = [range.getBoundingClientRect(), range.startContainer.parentElement!.closest(".thread-scroll")!.getBoundingClientRect()];
    return { text: range.toString(), isInView: place.top >= view.top && place.bottom <= view.bottom };
  });

/** Nothing lies over the row that begins with this text. */
const isFreeOfBar = (page: Page, text: string) =>
  screen(page).evaluate((el, text) => {
    const id = el.closest<HTMLElement>("[data-pane-session]")!.dataset.paneSession!;
    const rows = window.__tronScreen!(id).split("\n");
    const { left, top, width, height } = el.getBoundingClientRect();
    const y = top + ((rows.findIndex((row) => row.startsWith(text)) + 0.5) * height) / rows.length;
    return [0.1, 0.3, 0.5].every((part) => !document.elementFromPoint(left + part * width, y)?.closest(".find"));
  }, text);

test.describe("with a conversation", () => {
  let model: Awaited<ReturnType<typeof startModel>>;
  test.beforeEach(async ({ page }) => {
    model = await startModel(["finder"], () => ANSWER);
    await useServer(page, model.address, "finder");
  });
  test.afterEach(() => model.stop());

  test("words are found in the conversation, however they look, and stay marked", async ({ page }) => {
    const conversation = await submit(page, "where do they live?", "ask");
    await expect(conversation).toContainText("KINGFISHER again");
    // A long answer is read from its start.
    await shown(page, ".thread-scroll").hover();
    await page.mouse.wheel(0, 1);
    await page.keyboard.press(FIND);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveAccessibleName("Find in the conversation");
    await page.keyboard.type("kingfisher");
    const total = bar(page).locator("output");
    await expect(total).toHaveText("1 of 3");
    for (const [key, at, text] of [["Enter", 2, "kingfisher"], ["Enter", 3, "KINGFISHER"], ["Enter", 1, "kingfisher"], ["Shift+Enter", 3, "KINGFISHER"], ["Shift+Enter", 2, "kingfisher"]] as const) {
      await page.keyboard.press(key);
      await expect(total).toHaveText(`${at} of 3`);
      await expect.poll(() => markedNow(page)).toEqual({ text, isInView: true });
    }
    await page.keyboard.press("Escape");
    await expect(bar(page)).toHaveCount(0);
    expect(await markedNow(page)).toBeNull();
    await expect(page.locator(sel.boxText)).toBeFocused();

    // Whoever used the terminal last looks for something there.
    await screen(page).click();
    await page.keyboard.press(FIND);
    await expect(field(page)).toHaveAccessibleName("Find in the terminal");
  });

  test("what was said in another session opens at its place", async ({ page }) => {
    const conversation = await submit(page, "where do they live?", "ask");
    await expect(conversation).toContainText("KINGFISHER again");
    const first = await firstSession(page);
    await page.getByTestId("tab-create").click();
    await expect(shown(page, "[data-pane-session]")).not.toHaveAttribute("data-pane-session", first);
    await page.keyboard.press(SESSIONS);
    await page.keyboard.type("dives for fish");
    const hit = page.getByRole("option", { name: /A kingfisher dives for fish/ });
    await expect(hit).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(shown(page, "[data-pane-session]")).toHaveAttribute("data-pane-session", first);
    await expect(field(page)).toHaveValue("dives for fish");
    await expect(field(page)).toBeFocused();
    await expect.poll(() => markedNow(page)).toEqual({ text: "dives for fish", isInView: true });
  });
});

test("what another session printed long ago opens at its place, here and on a phone", async ({ page, browser }) => {
  await typeInTerminal(page, "echo heron'-'on'-'the'-'roof");
  await expectScreen(screen(page)).toContain("heron-on-the-roof");
  await typeInTerminal(page, count(1, 900));
  await expectScreen(screen(page)).toMatch(/^900$/m);
  const first = await firstSession(page);
  await page.getByTestId("tab-create").click();
  await expect(shown(page, "[data-pane-session]")).not.toHaveAttribute("data-pane-session", first);
  await expectScreen(screen(page)).toMatch(/\S/);

  await page.keyboard.press(SESSIONS);
  await page.keyboard.type("heron-on");
  await expect(page.getByRole("option", { name: /heron-on-the-roof/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(shown(page, "[data-pane-session]")).toHaveAttribute("data-pane-session", first);
  await expect(field(page)).toHaveValue("heron-on");
  await expect(field(page)).toBeFocused();
  await expect(bar(page).locator("output")).toHaveText("1 of 1");
  await expectScreen(screen(page)).toContain("heron-on-the-roof");

  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const row = phone.locator(".session-row[data-elsewhere]").first();
    await row.locator(".session-open").tap();
    await expectScreen(screen(phone), 15_000).toMatch(/\S/);
    await phone.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    await phone.getByRole("button", { name: "Search", exact: true }).tap();
    await phone.getByTestId("command-palette-input").fill("heron-on");
    await phone.getByRole("option", { name: /heron-on-the-roof/ }).tap();
    await expect(field(phone)).toHaveValue("heron-on");
    // Its keyboard would cover what was found, and so would the bar.
    await expect(field(phone)).not.toBeFocused();
    await expectScreen(screen(phone)).toContain("heron-on-the-roof");
    await expect.poll(() => isFreeOfBar(phone, "heron-on-the-roof")).toBe(true);
  });
});
