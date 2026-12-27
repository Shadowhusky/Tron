import { expect, type Locator, type Page } from "@playwright/test";
import { sel } from "./selectors";

declare global {
  interface Window {
    __tronScreen?: (sessionId: string, lines?: number) => string;
    __tronScroll?: (sessionId: string) => { top: number; bottom: number; cols: number } | null;
  }
}

/**
 * The rows a terminal shows, one line each. Drawn with WebGL a terminal leaves no text in the page, so the terminal
 * itself is asked. `terminal` is any element inside its pane, like `.xterm-screen`.
 */
export const screenText = (terminal: Locator) =>
  terminal.evaluate((el) => {
    const id = el.closest<HTMLElement>("[data-pane-session]")?.dataset.paneSession;
    return (id && window.__tronScreen?.(id)) || "";
  });

export const expectScreen = (terminal: Locator, timeout?: number) => expect.poll(() => screenText(terminal), { timeout });

export const countOnScreen = async (terminal: Locator, text: string) => (await screenText(terminal)).split(text).length - 1;

/** The session shown by the first terminal. */
export const firstSession = (page: Page) => page.locator("[data-pane-session]").first().getAttribute("data-pane-session") as Promise<string>;

/** Clicks what stands at the start of a row in the terminal that is on screen, once it is a link. */
export async function clickRow(page: Page, text: string) {
  const screen = page.locator(".xterm-screen").locator("visible=true");
  await expectScreen(screen, 15_000).toMatch(new RegExp(`^${text.replace(/[.?/]/g, "\\$&")}`, "m"));
  const rows = (await screenText(screen)).split("\n");
  const { x, y, height } = (await screen.boundingBox())!;
  const at = [x + 14, y + ((rows.findIndex((row) => row.startsWith(text)) + 0.5) * height) / rows.length] as const;
  await page.mouse.move(at[0] + 3, at[1]);
  await page.mouse.move(...at);
  await expect(screen.locator("xpath=ancestor-or-self::*[contains(@class,'xterm-cursor-pointer')]|.//*[contains(@class,'xterm-cursor-pointer')]").first()).toBeAttached();
  await page.mouse.click(...at);
}

/** The same with a finger, which has no pointer that shows the link first. The list of sessions has to be gone. */
export async function tapRow(page: Page, text: string) {
  await expect(page.locator(sel.tabBar)).toBeHidden();
  const terminal = page.locator(`${sel.activeTab} .xterm-screen:visible`).first();
  await expectScreen(terminal, 15_000).toContain(text);
  const rows = (await screenText(terminal)).split("\n");
  const { x, y, height } = (await terminal.boundingBox())!;
  await page.touchscreen.tap(x + 20, y + ((rows.findIndex((row) => row.startsWith(text)) + 0.5) * height) / rows.length);
}
