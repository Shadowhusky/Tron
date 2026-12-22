import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Locator } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { expectScreen, screenText } from "../helpers/screen";
import { onWindows, removeFolder } from "../helpers/shell";

/** Drops a file made in the page onto the terminal, the way a drag from a browser ends. */
const dropMadeFile = (terminal: Locator) =>
  terminal.evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(new File(["made in a page"], "note.txt", { type: "text/plain" }));
    el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data }));
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  });

test.describe("Dropping files", () => {
  let folder: string;
  test.beforeEach(() => {
    folder = fs.mkdtempSync(path.join(onWindows ? fs.realpathSync.native(os.tmpdir()) : "/tmp", "tron-drop-"));
  });
  test.afterEach(() => removeFolder(folder));

  test("a file from the disk is typed as its own path, quoted for the shell", async ({ page }) => {
    fs.mkdirSync(path.join(folder, "it's"));
    const files = [path.join(folder, "it's", "a b.txt"), path.join(folder, "$HOME (1).txt"), path.join(folder, "plain.txt")];
    for (const file of files) fs.writeFileSync(file, "x");
    const terminal = page.locator(".xterm-screen").first();
    await expect(terminal).toBeVisible({ timeout: 15_000 });
    await terminal.click();
    if (onWindows) {
      await page.keyboard.type("function show { $args | % { \"[$_]\" } }");
      await page.keyboard.press("Enter");
    }
    await page.keyboard.type(onWindows ? "show " : "printf '[%s]\\n' ");

    const input = await page.evaluateHandle(() => {
      const element = Object.assign(document.createElement("input"), { type: "file", multiple: true });
      document.body.append(element);
      return element;
    });
    await input.setInputFiles(files);
    await terminal.evaluate((el, input) => {
      const data = new DataTransfer();
      for (const file of input.files ?? []) data.items.add(file);
      el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data }));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    }, input);
    await expectScreen(terminal).toContain("plain.txt ");
    await page.keyboard.press("Enter");
    for (const file of files) await expectScreen(terminal).toContain(`[${file}]`);
  });

  test("something that is no file here is copied, and the copy is typed", async ({ page }) => {
    const terminal = page.locator(".xterm-screen").first();
    await expect(terminal).toBeVisible({ timeout: 15_000 });
    await terminal.click();
    await page.keyboard.type("cat ");
    await dropMadeFile(terminal);
    // Windows breaks a long line itself, so there the rows are put together again.
    await expect.poll(async () => (await screenText(terminal)).replace(/\n/g, "")).toMatch(/tron-images[\\/]paste-\d+-[0-9a-f]{6}\.txt\s*$/);
    await page.keyboard.press("Enter");
    await expectScreen(terminal).toContain("made in a page");
  });
});
