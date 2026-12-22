import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows } from "../helpers/shell";

// What somebody does on the first day: the prompt of oh-my-zsh, folders in Chinese and with spaces, functions, loops.

const ZSHRC = String.raw`setopt PROMPT_SUBST
PROMPT='%F{green}➜%f  %F{cyan}%1~%f git:(main) ✗ '
greet() { echo "hello $1" }
`;

const box = (page: Page) => page.locator(sel.boxText).locator("visible=true");
const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true");

test.beforeEach(async ({ page, electronApp }) => {
  test.skip(onWindows, "The profile of PowerShell belongs to whoever runs the tests.");
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  fs.writeFileSync(path.join(home, ".zshrc"), ZSHRC);
  fs.mkdirSync(path.join(home, "项目", "app one"), { recursive: true });
  fs.writeFileSync(path.join(home, "项目", "app one", "说明 v2.md"), "# 你好\n");
  await page.locator(sel.tabCreate).click();
  await expectScreen(screen(page)).toContain("➜");
});

test("everyday lines run as they are typed", async ({ page }) => {
  const run = async (line: string, seen: RegExp) => {
    await box(page).fill(line);
    await expect(page.locator(sel.key).locator("visible=true")).toContainText("Run");
    await box(page).press("Enter");
    await expectScreen(screen(page)).toMatch(seen);
  };
  await run("cd 项目", /项目 git/);
  await run('cd "app one" && cat 说明*', /你好/);
  await run("greet world", /hello world/);
  await run("for i in 1 2 3; do echo n$i; done", /n1\s+n2\s+n3/);
  await run('echo "is it the end"', /\nis it the end/);
  await run("touch a b c && ls", /\s+a\s+b\s+c\s/);
  await run("made() { echo made-for-$1; }", /made\(\) \{.*\}\s+➜/);
  await run("made you", /made-for-you/);
  await run("cd ..", /➜\s+项目 git:\(main\) ✗\s*$/);
});

test("Tab completes a name at once, however fast it comes", async ({ page }) => {
  await box(page).fill("cat 项目/app");
  await page.keyboard.press("Tab");
  await expect(box(page)).toHaveValue("cat 项目/app\\ one");
  await box(page).fill("cat 项目/app\\ one/说");
  await page.keyboard.press("Tab");
  await expect(box(page)).toHaveValue("cat 项目/app\\ one/说明\\ v2.md");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toContain("你好");
  // Behind a space it shows what is there.
  await box(page).fill("cd ");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("option", { name: "cd 项目" })).toBeVisible();
});
