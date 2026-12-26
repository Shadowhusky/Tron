import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel } from "../helpers/model";
import { goTo, makeProject } from "../helpers/project";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { openPhone } from "../helpers/phone";
import { TestServer } from "../helpers/server";
import { useServer } from "../helpers/settings";
import { onWindows, show } from "../helpers/shell";

// What a terminal shows of a file is a click away from the file, however it is wrapped, framed or cut.

const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true").first();
const menu = (page: Page) => page.getByRole("menu", { name: "File" });
const pointer = (page: Page) => page.locator(".xterm-screen.xterm-cursor-pointer, .xterm-screen .xterm-cursor-pointer, .xterm-cursor-pointer");

const setSize = (app: ElectronApplication, width: number, height: number) =>
  app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);

/** The middle of a text on the screen. It can begin in a row and end in a later one. */
async function middleOf(page: Page, text: string) {
  const rows = (await screenText(screen(page))).split("\n");
  const row = rows.findLastIndex((line) => line.includes(text));
  expect(row, `${text} in\n${rows.join("\n")}`).toBeGreaterThanOrEqual(0);
  const { x, y, width, height } = (await screen(page).boundingBox())!;
  const cols = await page.evaluate((id) => window.__tronScroll!(id)!.cols, await firstSession(page));
  const at = rows[row].indexOf(text) + text.length / 2;
  return [x + (at * width) / cols, y + ((row + 0.5) * height) / rows.length] as const;
}

/** Clicks like somebody who goes there and presses at once. */
async function press(page: Page, text: string) {
  const [x, y] = await middleOf(page, text);
  await page.mouse.move(x, y - 60);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

const run = async (page: Page, line: string) =>
  page.evaluate(([id, data]) => window.electron!.ipcRenderer.send("terminal.write", { id, data }), [await firstSession(page), `${line}\r`]);

async function shows(page: Page, name: string, text: string) {
  const file = path.join(test.info().outputDir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  await run(page, "clear");
  await run(page, show(`"${file}"`));
}

test("a path is one link however it is wrapped, framed or cut", async ({ page, electronApp }) => {
  const project = makeProject();
  project.write("src/components/layout/TerminalPane.tsx", "one\ntwo\nthree\n");
  project.write("My Project/notes for today.md", "x\n");
  await setSize(electronApp, 900, 700);
  await goTo(page, project.top);

  const cases: [string, string, string][] = [
    ["framed.txt", "╭──────────────────────────────╮\n│ src/components/layout/Termin │\n│ alPane.tsx:2:1               │\n╰──────────────────────────────╯\n", "alPane"],
    ["cut.txt", " .../components/layout/TerminalPane.tsx | 12 ++--\n", "layout/Term"],
    ["spaces.txt", "⏺ Update(My Project/notes\n      for today.md)\n", "today"],
    ["long.txt", `${"at ".repeat(30)}src/components/layout/TerminalPane.tsx:3 and so on\n`, "TerminalPane"],
  ];
  const files = ["src/components/layout/TerminalPane.tsx:2:1", "src/components/layout/TerminalPane.tsx", "My Project/notes for today.md", "src/components/layout/TerminalPane.tsx:3"];
  for (const [i, [name, text, where]] of cases.entries()) {
    await shows(page, name, `${text}that was ${name}\n`);
    // The case before looks nearly the same.
    await expectScreen(screen(page)).toMatch(new RegExp(`^that was ${name}`, "m"));
    await press(page, where);
    await expect(menu(page), name).toBeVisible();
    await expect(menu(page), name).toContainText(onWindows ? files[i].replaceAll("/", "\\") : files[i]);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
  }
  await project.clean();
});

test("Escape closes a menu, and the program below hears nothing of it", async ({ page }) => {
  test.skip(onWindows, "cat -v shows the keys, and is there on a Mac and on Linux");
  await expectScreen(screen(page)).toMatch(/\S/);
  await run(page, "clear; echo Docs at https://vite.dev; cat -v");
  await expectScreen(screen(page)).toMatch(/^Docs at/m);
  await press(page, "vite.dev");
  const links = page.getByRole("menu", { name: "Link" });
  await expect(links).toBeVisible();
  // On a busy computer the keys are still in the terminal when the menu is there already.
  await page.locator(".xterm-helper-textarea").first().evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true })));
  await expect(links).toBeHidden();
  await run(page, "after");
  await expectScreen(screen(page)).toMatch(/^after$/m);
  await expectScreen(screen(page)).not.toContain("^[");
});

test("where several files fit, somebody chooses, and what is no file is no link", async ({ page }) => {
  const project = makeProject();
  for (const file of ["web/pages/index.ts", "web/server/index.ts"]) project.write(file, "x\n");
  await goTo(page, project.top);
  await shows(page, "several.txt", "index.ts:1: something\nabsent.ts:3 and or/not\n");
  await expectScreen(screen(page)).toContain("absent.ts:3");
  await press(page, "index.ts:1");
  const which = page.getByRole("menu", { name: "Which file" });
  await expect(which.getByRole("menuitem")).toHaveText(onWindows ? ["pages\\index.ts", "server\\index.ts"] : ["pages/index.ts", "server/index.ts"]);
  await which.getByRole("menuitem").nth(1).click();
  await expect(menu(page)).toContainText(onWindows ? "web\\server\\index.ts:1" : "web/server/index.ts:1");
  await page.keyboard.press("Escape");

  await press(page, "absent.ts");
  await page.waitForTimeout(500);
  await expect(menu(page)).toHaveCount(0);
  await expect(pointer(page)).toHaveCount(0);
  await project.clean();
});

test("every name that ls prints can be opened, from the folder it was asked about", async ({ page }) => {
  test.skip(onWindows, "PowerShell cuts long names itself");
  const project = makeProject();
  project.write("papers/Notes for today.md", "x\n");
  project.write("papers/plan b/x.md", "x\n");
  await goTo(page, project.top);
  await run(page, "clear");
  await run(page, "ls papers; cd src");
  await expectScreen(screen(page)).toContain("Notes for today.md");
  await press(page, "for today");
  await expect(menu(page)).toContainText("papers/Notes for today.md");
  await page.keyboard.press("Escape");
  await press(page, "plan b");
  await expect(menu(page)).toContainText("papers/plan b");
  await expect(menu(page).getByRole("menuitem", { name: "Edit", exact: true })).toHaveCount(0);
  await project.clean();
});

test("the files that an answer names can be opened, also in code and from a link of the model", async ({ page }) => {
  const project = makeProject();
  project.write("src/ui/Panes.tsx", "x\n");
  const answer = "The sum in `src/cart.ts:9` is wrong. Look at [the notes](notes.md) and Panes.tsx, not at `src/absent.ts`.";
  const model = await startModel(["reads"], (request) => (isAgentRequest(request) ? JSON.stringify({ tool: "final_answer", content: answer }) : "Links"));
  try {
    await useServer(page, model.address, "reads");
    await goTo(page, project.top);
    await submit(page, "Why is the total wrong?");
    const links = page.locator(".answer a");
    await expect(links).toHaveText(["src/cart.ts:9", "the notes", "Panes.tsx"], { timeout: 20_000 });
    for (const [i, file] of ["src/cart.ts:9", "notes.md", "src/ui/Panes.tsx"].entries()) {
      await links.nth(i).click();
      await expect(menu(page)).toContainText(onWindows ? file.replaceAll("/", "\\") : file);
      await page.keyboard.press("Escape");
      await expect(menu(page)).toHaveCount(0);
    }
  } finally {
    model.stop();
    await project.clean();
  }
});

test("what an answer names is a link as soon as it is found, also when the search for the rest takes long", async ({ page, electronApp }) => {
  const project = makeProject();
  project.write("src/ui/Panes.tsx", "x\n");
  const model = await startModel(["reads"], (request) => (isAgentRequest(request) ? JSON.stringify({ tool: "final_answer", content: "Look at `src/cart.ts:9`, [the head](Panes.tsx) and Panes.tsx." }) : "Links"));
  await electronApp.evaluate(({ ipcMain }, files) => {
    let asked = 0;
    ipcMain.removeHandler("file.named");
    ipcMain.handle("file.named", (_event, { folder }: { folder: string }) => ({ success: true, top: folder, ...(asked++ < 2 ? { files: [], later: true } : { files, later: false }) }));
  }, [path.join("src", "ui", "Panes.tsx")]);
  // A busy page hears of several changes at once, and only the last one holds.
  await page.evaluate(() => {
    const Real = window.IntersectionObserver;
    window.IntersectionObserver = class extends Real {
      constructor(hear: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, it) => hear([...entries.map((entry) => Object.create(entry, { isIntersecting: { value: false } })), ...entries], it), options);
      }
    };
  });
  try {
    await useServer(page, model.address, "reads");
    await goTo(page, project.top);
    await submit(page, "Where is it?");
    const links = page.locator(".answer a");
    await expect(links).toHaveText(["src/cart.ts:9", "the head"]);
    await expect(links).toHaveText(["src/cart.ts:9", "the head", "Panes.tsx"]);
    await links.nth(1).click();
    await expect(menu(page)).toContainText(path.join("src", "ui", "Panes.tsx"));
  } finally {
    model.stop();
    await project.clean();
  }
});

test("a tap on a phone opens what it is on, also the part of a path in the next row", async ({ browser }) => {
  test.skip(onWindows, "The server's own shell needs a Unix home folder here");
  const tron = await TestServer.start();
  const project = makeProject();
  project.write("src/components/layout/TerminalPane.tsx", "one\ntwo\n");
  try {
    const { page, context } = await openPhone(browser, { width: 393, height: 760, strip: 34 });
    await page.goto(await tron.invite());
    await goTo(page, project.top);
    await shows(page, "long.txt", "Error in src/components/layout/TerminalPane.tsx:2 and there is more to say about it.\n");
    await expectScreen(screen(page)).toContain("Error in");
    const rows = (await screenText(screen(page))).split("\n");
    const last = rows.findLast((row) => /Pane\.tsx|\.tsx|sx:2/.test(row))!;
    const [x, y] = await middleOf(page, /[\w.]*sx:2|[\w.]*Pane\.tsx/.exec(last)![0]);
    await page.touchscreen.tap(x, y);
    await expect(menu(page)).toContainText("src/components/layout/TerminalPane.tsx:2");
    await page.keyboard.press("Escape");

    // The first touch opens a page as well, before the files of that row were looked for.
    await shows(page, "page.txt", "Docs at https://vite.dev/config and more.\n");
    await expectScreen(screen(page)).toContain("vite.dev");
    await page.touchscreen.tap(...(await middleOf(page, "vite.dev")));
    await expect(page.getByRole("menu", { name: "Link" })).toContainText("https://vite.dev/config");
    await context.close();
  } finally {
    await tron.end();
    await project.clean();
  }
});
