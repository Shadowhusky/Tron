import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { startModel } from "../helpers/model";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

/** Types in the terminal, like somebody who works there. */
const typeInTerminal = (page: Page, line: string) =>
  page.evaluate((data) => {
    const { tabs, activeTabId } = JSON.parse(localStorage.getItem("tron_layout_v1")!);
    const id = tabs.find((t: { id: string }) => t.id === activeTabId).activeSessionId;
    window.electron!.ipcRenderer.send("terminal.write", { id, data: `${data}\r` });
  }, line);

test("a misspelt command is offered again, and only Tab asks a model about another failure", async ({ page, electronApp }) => {
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  fs.mkdirSync(path.join(home, "Downloads"));
  const asked: string[] = [];
  const model = await startModel(["project-test"], (request) => {
    if (!request.includes("A command failed")) return "OK";
    asked.push(request);
    return "COMMAND: ls -la\nTEXT: The file is not there.";
  });
  const hint = page.locator(".composer-hint");
  const text = page.locator(sel.boxText);
  try {
    await useServer(page, model.address, "project-test");
    await expect(hint).toContainText("Type a command");

    await typeInTerminal(page, "cd Dowloads");
    await expect(hint).toContainText("cd Downloads");
    await text.press("Tab");
    await expect(text).toHaveValue("cd Downloads");
    await text.press("Enter");
    await expect(hint).toContainText("Type a command");

    await typeInTerminal(page, "grep nothing /dev/null");
    await typeInTerminal(page, "ls nowhere-to-be-found");
    await expect(hint).toContainText("Have project-test fix it");
    expect(asked).toHaveLength(0);
    await text.press("Tab");
    await expect(text).toHaveValue("ls -la");
    await expect(page.locator(sel.key)).toContainText("Run");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("ls nowhere-to-be-found");

    await text.press("Escape");
    await expect(hint).toContainText("Have project-test fix it");
    await text.pressSequentially("e");
    await expect(hint).toBeHidden();
  } finally {
    model.stop();
  }
});
