import type { Page } from "@playwright/test";

/** Types in the terminal of the active tab, like somebody who works there. */
export const typeInTerminal = (page: Page, line: string) =>
  page.evaluate((data) => {
    const { tabs, activeTabId } = JSON.parse(localStorage.getItem("tron_layout_v1")!);
    const id = tabs.find((t: { id: string }) => t.id === activeTabId).activeSessionId;
    window.electron!.ipcRenderer.send("terminal.write", { id, data: `${data}\r` });
  }, line);
