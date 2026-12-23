import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows, quoted } from "../helpers/shell";

const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true").first();
const box = (page: Page) => page.locator(sel.boxText);
const prompt = (page: Page) => expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);

/** Runs what is in the box, after something was left in the terminal. */
async function runs(page: Page, command: string) {
  await box(page).click();
  await box(page).fill(command);
  await expect(page.locator(sel.key)).toHaveText("Run");
  await page.keyboard.press("Enter");
}

test("the box runs what it shows, whatever stands at the prompt of the terminal", async ({ page }) => {
  await prompt(page);
  await screen(page).click();
  await page.keyboard.type("echo left-");
  await runs(page, "echo one");
  await expectScreen(screen(page)).toMatch(/^one$/m);
  expect(await screenText(screen(page))).not.toContain("left-echo");
  await prompt(page);

  // An earlier command that was only looked at, with the caret in the middle.
  await screen(page).click();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await runs(page, "echo two");
  await expectScreen(screen(page)).toMatch(/^two$/m);
  await prompt(page);

  // A quote that is still open.
  await screen(page).click();
  await page.keyboard.type("echo 'never closed");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  await runs(page, "echo three");
  await expectScreen(screen(page)).toMatch(/^three$/m);
});

test("lines that are sent right after each other run in that order", async ({ page }) => {
  await prompt(page);
  // The first one has to clear this away, which takes a moment.
  await screen(page).click();
  await page.keyboard.type("half a line");
  for (const word of ["first", "second", "third"]) {
    await box(page).fill(`echo the-${word}`);
    await box(page).press("Enter");
  }
  await expectScreen(screen(page)).toMatch(/^the-first\s*$[^]*^the-second\s*$[^]*^the-third\s*$/m);

  // A line that was just sent is no line that was begun: nothing is given up, and no command is stopped.
  await prompt(page);
  const given = () => screenText(screen(page)).then((text) => text.split("^C").length);
  const before = await given();
  for (const word of ["fourth", "fifth", "sixth"]) {
    await box(page).fill(`sleep 1; echo the-${word}`);
    await box(page).press("Enter");
  }
  await expectScreen(screen(page), 15_000).toMatch(/^the-fourth\s*$[^]*^the-fifth\s*$[^]*^the-sixth\s*$/m);
  expect(await given()).toBe(before);
});

test("several lines and tabs arrive as they are", async ({ page, electronApp }) => {
  test.skip(onWindows, "PowerShell has no here-documents like these.");
  await prompt(page);
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  const file = path.join(home, "lines.txt");
  const text = "first\n\tindented by a tab\n\n  and by two spaces\nlast";
  await box(page).click();
  await box(page).fill(`cat > ${quoted(file)} <<'END'\n${text}\nEND`);
  await page.keyboard.press("Enter");
  await expect.poll(() => fs.existsSync(file) && fs.readFileSync(file, "utf8")).toBe(`${text}\n`);

  // Two paths are two paths, also where the first one looks like the start of a longer name.
  await prompt(page);
  await box(page).fill("cd ~ && cp ./lines.txt copy.txt");
  await page.keyboard.press("Enter");
  await prompt(page);
  await box(page).fill("cp ./copy.txt again.txt");
  await page.keyboard.press("Enter");
  await expect.poll(() => fs.existsSync(path.join(home, "again.txt"))).toBe(true);
  fs.mkdirSync(path.join(home, "Two Words"));
  await prompt(page);
  await box(page).fill("cd ~/Two Words");
  await page.keyboard.press("Enter");
  await prompt(page);
  await box(page).fill("pwd");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toMatch(/\/Two Words$/m);

  // Two commands under each other both run, in their order.
  await prompt(page);
  await box(page).fill("echo upper\necho lower");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toMatch(/^upper$[^]*^lower$/m);
});

test("tabs arrive in an old bash too, which takes no text in one piece", async ({ page, electronApp }) => {
  test.skip(onWindows, "PowerShell has no here-documents like these.");
  await prompt(page);
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  const file = path.join(home, "tabs.txt");
  await box(page).click();
  await box(page).fill("bash --norc");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toMatch(/bash-[\d.]+\$\s*$/);
  // Bash from 5.1 on can do it, and older ones do not know the name.
  await box(page).fill("bind 'set enable-bracketed-paste off' 2>/dev/null; echo off''now");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toMatch(/^offnow$[^]*\$\s*$/m);
  const text = "first\n\tindented\ta tab\nlast";
  await box(page).fill(`cat > ${quoted(file)} <<'END'\n${text}\nEND`);
  await page.keyboard.press("Enter");
  await expect.poll(() => fs.existsSync(file) && fs.readFileSync(file, "utf8")).toBe(`${text}\n`);
});

/** The clipboard belongs to whoever runs the tests. */
const pasteWithKeys = (page: Page, text: string) =>
  page.locator(".xterm-helper-textarea").evaluate((field, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, text);

async function pasteWithMenu(page: Page, text: string) {
  await page.evaluate((text) => Object.assign(navigator.clipboard, { read: async () => [], readText: async () => text }), text);
  await screen(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Paste" }).click();
}

test("a paste waits for Return, whatever it holds", async ({ page }) => {
  test.skip(onWindows, "PowerShell on Windows takes no pastes in one piece.");
  await prompt(page);
  for (const paste of [pasteWithKeys, pasteWithMenu]) {
    await screen(page).click();
    await paste(page, `echo first-$((40+1))\n\techo "second-$((40+2))\u001b[201~"\necho third-$((40+3))\n`);
    await page.waitForTimeout(700);
    expect(await screenText(screen(page)), paste.name).not.toMatch(/(first|second|third)-4\d/);
    await page.keyboard.press("Enter");
    await expectScreen(screen(page)).toMatch(/^first-41$[^]*^second-42\[201~$[^]*^third-43$/m);
    await prompt(page);
    await page.keyboard.press("Control+l");
    await expectScreen(screen(page)).not.toContain("third-43");
  }
});

test("a shell that would run each line at once is asked about first", async ({ page }) => {
  await prompt(page);
  if (!onWindows) {
    await runs(page, "unset zle_bracketed_paste");
    await prompt(page);
  }
  await screen(page).click();
  // One line waits for Return, also when it was copied with its end.
  await pasteWithKeys(page, "echo single-$((40+1))\n");
  await expectScreen(screen(page)).toMatch(/echo single-/);
  await page.waitForTimeout(500);
  expect(await screenText(screen(page))).not.toContain("single-41");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toMatch(/^single-41$/m);
  await prompt(page);

  const question = page.getByRole("dialog");
  await pasteWithKeys(page, "echo one-$((40+1))\necho two-$((40+2))\n");
  await expect(question).toContainText("Paste 2 lines?");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await screenText(screen(page))).not.toContain("one-41");
  await pasteWithKeys(page, "echo one-$((40+1))\necho two-$((40+2))\n");
  await question.getByRole("button", { name: "Paste", exact: true }).click();
  await expectScreen(screen(page)).toMatch(/^one-41$/m);
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toMatch(/^two-42$/m);
});
