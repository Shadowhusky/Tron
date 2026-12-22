import { expect, type Locator, type Page } from "@playwright/test";

declare global {
  interface Window {
    __tronScreen?: (sessionId: string, lines?: number) => string;
    __tronScroll?: (sessionId: string) => { top: number; bottom: number } | null;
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
