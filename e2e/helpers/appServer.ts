import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { freePort } from "./server";
import { slowDown } from "./slow";

export type Ipc = <T>(channel: string, ...data: unknown[]) => Promise<T>;

/** What the app's own page asks its main process. */
export const ipcOf = (page: Page): Ipc => (channel, ...data) =>
  page.evaluate(([channel, data]) => window.electron.ipcRenderer.invoke(channel as string, ...(data as unknown[])), [channel, data] as const) as never;

/** Starts the app's web server for this computer only, and stops it afterwards. */
export async function servingFromApp(app: Page, work: (url: string, ipc: Ipc) => Promise<void>) {
  const ipc = ipcOf(app);
  // Somebody else may have taken the port since then, and Tron goes on to the next one.
  const { success, port } = await ipc<{ success: boolean; port: number }>("webServer.start", await freePort(), false);
  expect(success).toBe(true);
  try {
    await work(`http://127.0.0.1:${port}`, ipc);
  } finally {
    await ipc("webServer.stop").catch(() => {});
  }
}

/** A browser that came in with a code in the address, as after a scan. */
export async function signedInBrowser(browser: Browser, url: string, ipc: Ipc, options: BrowserContextOptions = {}) {
  const { code } = await ipc<{ code: string }>("devices.code");
  const page = await (await browser.newContext(options)).newPage();
  await slowDown(page);
  await page.goto(`${url}/?skip-setup=true#${code}`);
  return page;
}
