import type { Page } from "@playwright/test";
import { onWindows } from "./shell";

/** Types in the terminal of the active tab, like somebody who works there. */
export async function typeInTerminal(page: Page, line: string) {
  await page.waitForFunction(() => localStorage.getItem("tron_layout_v1"));
  await page.evaluate((data) => {
    const { tabs, activeTabId } = JSON.parse(localStorage.getItem("tron_layout_v1")!);
    const id = tabs.find((t: { id: string }) => t.id === activeTabId).activeSessionId;
    window.electron!.ipcRenderer.send("terminal.write", { id, data: `${data}\r` });
  }, line);
}

/** Whether a program runs in a terminal. Windows does not say which one, there only the shell says that a command runs. */
export async function runsIn(page: Page, id: string, program: string): Promise<boolean> {
  const ask = (channel: string) =>
    page.evaluate(([channel, id]) => window.electron!.ipcRenderer.invoke(channel, id), [channel, id]) as Promise<string>;
  if (!onWindows) return (await ask("terminal.foreground")) === program;
  // eslint-disable-next-line no-control-regex
  return /TronBlockStart;[^\x07]*\x07(?![^]*TronPrompt)/.test(await ask("terminal.getHistory"));
}
