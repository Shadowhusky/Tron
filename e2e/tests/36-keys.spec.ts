import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { asks, oldConsole, onWindows, runsNode } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";

const isMac = process.platform === "darwin";
const keysFor = (mac: string, other: string) => (isMac ? mac : other);
const screen = (page: Page) => page.locator(".xterm-screen").locator("visible=true").first();
const box = (page: Page) => page.locator(sel.boxText).locator("visible=true").first();
const secret = '[data-testid="box-secret"]';

/** Shows every key it gets on a screen of its own, until `q`. */
const FULL = `
process.stdout.write("\\x1b[?1049h\\x1b[Hgot:");
process.stdin.setRawMode(true).on("data", (data) => {
  if (String(data) !== "q") return process.stdout.write(String(data));
  process.stdout.write("\\x1b[?1049l");
  console.log("left the screen");
  process.exit();
});`;

/** Asks for a password without showing it, and says only how long it was. */
const PASSWORD = `
let said = "";
process.stdout.write("Password: ");
process.stdin.setRawMode(true).on("data", (data) => {
  said += data;
  if (!said.endsWith("\\r")) return;
  console.log("\\nletters: " + (said.length - 1));
  process.exit();
});`;

/** Two questions, one after the other. */
const QUESTIONS = `
const lines = require("node:readline").createInterface({ input: process.stdin, output: process.stdout });
lines.question("Your name: ", (name) => {
  console.log("Hello " + name + ".");
  lines.question("Go on? [Y/n] ", (yes) => { console.log("went on with " + JSON.stringify(yes)); lines.close(); });
});`;

const program = (code: string) => runsNode(test.info().outputDir, code);

async function runFromBox(page: Page, line: string) {
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  await box(page).click();
  await box(page).fill(line);
  await page.keyboard.press("Enter");
  await expect(box(page)).toHaveValue("");
}

test("a program that takes the screen gets the keys, and the box has them again when it ends", async ({ page }) => {
  await expect(box(page)).toBeFocused();
  await runFromBox(page, program(FULL));
  await expectScreen(screen(page)).toContain("got:");
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await page.keyboard.type("abc");
  await expectScreen(screen(page)).toContain("got:abc");
  await expect(page.locator(sel.box)).toContainText("What you type goes to node");

  await page.keyboard.type("q");
  await expectScreen(screen(page)).toContain("left the screen");
  await expect(box(page)).toBeFocused();
  await page.keyboard.type("next");
  await expect(box(page)).toHaveValue("next");
});

test("a password goes to the program and nowhere else", async ({ electronApp, page }) => {
  const word = "kestrel-7-harbour";
  const line = program(PASSWORD);

  // Where one types without looking.
  await runFromBox(page, line);
  await expectScreen(screen(page)).toMatch(/^Password:/m);
  await page.keyboard.type(word);
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator(secret)).toHaveValue("");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toContain(`letters: ${word.length}`);
  await expect(box(page)).toBeFocused();

  // From the box it is hidden, and only Enter sends it, never to a model.
  await runFromBox(page, line);
  await expect(page.locator(secret)).toBeVisible();
  await page.locator(secret).click();
  await page.keyboard.type(word);
  await expect(page.locator(secret)).toHaveValue(word);
  await expect(page.locator(secret)).toHaveAttribute("type", "password");
  await expect(page.locator(sel.key)).toHaveText("Send");
  await expect(page.locator(sel.keyMenu)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await screenText(screen(page))).split(`letters: ${word.length}`).length).toBe(3);
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("");
  await page.keyboard.press("ArrowUp");
  await expect(box(page)).not.toHaveValue(word);

  // What is typed in the box is kept with the session a moment later. This is not.
  await page.waitForTimeout(1500);
  const profile = await electronApp.evaluate(() => process.env.TRON_TEST_PROFILE!);
  const files = fs.readdirSync(profile, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) {
    let text = "";
    try {
      text = fs.readFileSync(path.join(file.parentPath, file.name), "latin1");
    } catch (error) {
      // Windows lets nobody read a file that a browser has open.
      if (!onWindows) throw error;
    }
    expect(text.includes(word), file.name).toBe(false);
  }
});

test("a question is answered in the terminal or in the box, and asked about in the box", async ({ page }) => {
  await runFromBox(page, program(QUESTIONS));
  await expectScreen(screen(page)).toMatch(/^Your name:/m);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();

  // Whoever goes to the box stays there, also for the next question.
  await box(page).click();
  await expect(page.locator(sel.box)).toContainText("Answer node, or ask about it");
  await page.keyboard.type("what is this for?");
  await expect(page.locator(sel.key)).toHaveText("Ask");
  await box(page).fill("");
  await page.keyboard.type("Ada");
  await expect(page.locator(sel.key)).toHaveText("Send");
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toContain("Hello Ada.");
  await expectScreen(screen(page)).toMatch(/Go on\? \[Y\/n\]/);
  await expect(page.locator(sel.key)).toHaveText("Send");
  await expect(box(page)).toBeFocused();
  // Return alone takes what the program suggests.
  await page.keyboard.press("Enter");
  await expectScreen(screen(page)).toContain('went on with ""');

  // An answer is not a command to come back to.
  await expect(page.locator(sel.key)).toHaveText("");
  await page.keyboard.press("ArrowUp");
  await expect(box(page)).toHaveValue(/program-/);
});

test("nobody is interrupted: a text that is begun keeps the keys, and so does the terminal", async ({ page }) => {
  await runFromBox(page, program(`setTimeout(() => { ${PASSWORD} }, 1200);`));
  await page.keyboard.type("half a though");
  await expectScreen(screen(page)).toMatch(/^Password:/m);
  await page.keyboard.type("t");
  await expect(box(page)).toHaveValue("half a thought");
  await box(page).fill("");
  await screen(page).click();
  await page.keyboard.type("x\r");
  await expectScreen(screen(page)).toContain("letters: 1");

  // Who went there on their own stays there.
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await page.waitForTimeout(700);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
});

test("a question in a session out of sight is noticed, and the notice leads to it", async ({ page, electronApp }) => {
  // A hidden test has no icon in the Dock. The number would stand there, unless the person wants no notices.
  await page.evaluate(async () => {
    const { readConfig, writeConfig } = window.electron!.ipcRenderer;
    await writeConfig({ ...(await readConfig()), desktopNotifications: true });
  });
  await electronApp.evaluate(({ app }) => {
    if (app.dock) app.dock.setBadge = (text) => void Object.assign(globalThis, { badge: text });
  });
  const badge = () => electronApp.evaluate(() => (globalThis as { badge?: string }).badge);
  await page.reload();
  await runFromBox(page, program(`setTimeout(() => { ${PASSWORD} }, 1500);`));
  await page.keyboard.press(keysFor("Meta+t", "Control+Shift+T"));
  await expect(page.locator("[data-pane-session]")).toHaveCount(2);
  const notice = page.locator(".notice");
  await expect(notice).toContainText("node asks for a password");
  await expect(page.locator(".session-row").first()).toContainText("Needs you");
  await expect(page).toHaveTitle(/^\(1\) .+ — Tron$/);
  if (isMac) await expect.poll(badge).toBe("1");

  await notice.getByRole("button").first().click();
  await expectScreen(screen(page)).toMatch(/^Password:/m);
  await expect(page.locator(".xterm-helper-textarea:focus")).toHaveCount(1);
  await page.keyboard.type("abc\r");
  await expectScreen(screen(page)).toContain("letters: 3");
  await expect(page.locator(".session-row").first()).not.toContainText("Needs you");
  await expect(page).toHaveTitle(/^[^(].* — Tron$/);
  if (isMac) await expect.poll(badge).toBe("");
  await expect(notice).toHaveCount(0);
});

test("a program out of sight can call for somebody", async ({ page }) => {
  await runFromBox(page, program(`setTimeout(() => process.stdout.write("\\x07\\x1b]9;The backup is done\\x07"), 1500); setTimeout(() => {}, 4000);`));
  await page.keyboard.press(keysFor("Meta+t", "Control+Shift+T"));
  await expect(page.locator(".notice", { hasText: "node rang the bell" })).toBeVisible();
  await expect(page.locator(".notice", { hasText: "The backup is done" })).toBeVisible();
});

test("the keys that stop a program work from the box", async ({ page }) => {
  const forever = program(`console.log("run" + "ning"); setInterval(() => {}, 1000);`);
  await runFromBox(page, forever);
  await expectScreen(screen(page)).toMatch(/^running$/m);
  await expect(box(page)).toBeFocused();
  await page.keyboard.press("Control+c");
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);

  // What is being written stays, and the key does not promise to run it before the program is done.
  await runFromBox(page, forever);
  await expect.poll(async () => (await screenText(screen(page))).split(/^running$/m).length).toBe(3);
  await page.keyboard.type("git status");
  await expect(page.locator(sel.key)).toHaveText("Send");
  await page.keyboard.press("Control+c");
  await expect(page.locator(sel.key)).toHaveText("Run");
  await expect(box(page)).toHaveValue("git status");

  // Then it drops the line like a shell does, and undo brings it back.
  await page.keyboard.press("Control+c");
  await expect(box(page)).toHaveValue("");
  await page.keyboard.press(keysFor("Meta+z", "Control+z"));
  await expect(box(page)).toHaveValue("git status");
  await box(page).fill("");

  if (!onWindows) {
    await runFromBox(page, "cat");
    await page.waitForTimeout(500);
    await page.keyboard.press("Control+d");
    await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  }
  await page.keyboard.press("Control+l");
  await expectScreen(screen(page)).not.toContain("running");
});

test("after anything that was opened, typing goes on where it was", async ({ page }) => {
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  const press = (keys: string) => () => page.keyboard.press(keys);
  const overview = press(keysFor("Meta+Shift+O", "Control+Shift+O"));
  const palette = press(keysFor("Meta+p", "Control+Shift+P"));
  const settings = press(keysFor("Meta+,", "Control+,"));
  const escape = press("Escape");
  const row = page.locator(sel.session).first();
  const ways: Record<string, [() => Promise<unknown>, () => Promise<unknown>]> = {
    "the overview": [overview, escape],
    "the overview, with its keys": [overview, overview],
    "the palette": [palette, escape],
    "the settings": [settings, () => page.locator(sel.settingsBack).click()],
    "a new machine": [() => page.locator(sel.connectMachine).click(), escape],
    "the menu of the terminal": [() => screen(page).click({ button: "right" }), escape],
    "the menu of a session": [() => row.click({ button: "right" }), escape],
    "the menu for more": [() => page.locator(".box-add").click(), escape],
    "the menu of the key": [() => page.locator(sel.keyMenu).click(), escape],
    "a press on the session": [() => row.click(), async () => {}],
    "a press on nothing": [() => page.locator(".sidebar").click({ position: { x: 100, y: 500 } }), async () => {}],
  };
  for (const [name, [open, close]] of Object.entries(ways)) {
    await box(page).focus();
    await open();
    await page.waitForTimeout(350);
    await close();
    await page.waitForTimeout(350);
    await page.keyboard.type("xyz");
    await expect(box(page), name).toHaveValue("xyz");
    await box(page).fill("");
  }

  // The same for somebody who works in the terminal.
  await screen(page).click();
  await overview();
  await page.waitForTimeout(350);
  await escape();
  await page.waitForTimeout(350);
  await page.keyboard.type("in the terminal");
  await expectScreen(screen(page)).toMatch(/[❯%$#>] in the terminal/);
  await page.locator(".sidebar").click({ position: { x: 100, y: 500 } });
  await page.keyboard.type("!");
  await expectScreen(screen(page)).toMatch(/[❯%$#>] in the terminal!$/m);
});

test("what is typed right after calling the palette goes to it, also while the page has just started", async ({ page }) => {
  const slow = await page.context().newCDPSession(page);
  await slow.send("Emulation.setCPUThrottlingRate", { rate: 8 });
  await page.reload();
  await expect(box(page)).toBeFocused({ timeout: 30_000 });
  await page.keyboard.press(keysFor("Meta+p", "Control+Shift+P"));
  await page.keyboard.type("find in the");
  await expect(page.getByTestId("command-palette-input")).toHaveValue("find in the");
  await expect(box(page)).toHaveValue("");
  await expect(page.getByRole("option", { selected: true })).toContainText("Find in the terminal");
});

test("what somebody selects to copy stays selected while commands come and go", async ({ page }) => {
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  const id = await firstSession(page);
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (id) => (window as any).__agentStore.updateState(id, { isOverlayVisible: true, agentThread: [{ step: "separator", output: "What is wrong?" }, { step: "done", output: "The limiter counts one call twice." }] }),
    id,
  );
  await page.locator(".sheet[data-sheet=thread]").getByText("The limiter counts one call twice.").locator("visible=true").first().click({ clickCount: 3 });
  const selected = () => page.evaluate(() => getSelection()!.toString().trim());
  expect(await selected()).toBe("The limiter counts one call twice.");
  await typeInTerminal(page, program('setTimeout(() => { process.stdout.write("Go on? [Y/n] "); process.stdin.once("data", () => process.exit()); }, 300);'));
  await expect(page.locator(sel.box)).toContainText("What you type goes to node");
  expect(await selected()).toBe("The limiter counts one call twice.");
  await page.keyboard.type("y");
  await page.keyboard.press("Enter");
  await expect(page.locator(sel.box)).not.toContainText("What you type goes to node");
});

test("a new session and a split wait for the first letter", async ({ page }) => {
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  for (const keys of [keysFor("Meta+t", "Control+Shift+T"), keysFor("Meta+d", "Control+Shift+D")]) {
    const before = await page.locator("[data-pane-session]").count();
    await page.keyboard.press(keys);
    await expect(page.locator("[data-pane-session]")).toHaveCount(before + 1);
    await page.keyboard.type("here");
    await expect(page.locator(`${sel.boxText}:focus`)).toHaveValue("here");
    await page.locator(`${sel.boxText}:focus`).fill("");
  }

  // Between panes the keys go to the box as well.
  const [left, right] = [page.locator(`.workspace-tab[data-active] ${sel.boxText}`).nth(0), page.locator(`.workspace-tab[data-active] ${sel.boxText}`).nth(1)];
  await page.keyboard.press(keysFor("Meta+Alt+ArrowLeft", "Alt+Shift+ArrowLeft"));
  await page.keyboard.type("one");
  await page.keyboard.press(keysFor("Meta+Alt+ArrowRight", "Alt+Shift+ArrowRight"));
  await page.keyboard.type("two");
  await expect.poll(async () => [await left.inputValue(), await right.inputValue()].sort()).toEqual(["one", "two"]);
});

test("a Mac types its signs behind ⌥, moves along the line with ⌘, and repeats a key that is held", async ({ page, electronApp }) => {
  test.skip(!isMac, "Other systems have a key for these.");
  expect(await electronApp.evaluate(({ systemPreferences }) => systemPreferences.getUserDefault("ApplePressAndHoldEnabled", "boolean"))).toBe(false);

  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
  await screen(page).click();
  /** What the system reports for ⌥3 on a British keyboard, and ⌥L on a German one. */
  const option = (key: string, code: string, keyCode: number) =>
    page.locator(".xterm-helper-textarea").evaluate(
      (field, [key, code, keyCode]) => field.dispatchEvent(new KeyboardEvent("keydown", { key, code, keyCode, altKey: true, bubbles: true, cancelable: true } as KeyboardEventInit)),
      [key, code, keyCode] as const,
    );
  await page.keyboard.type("two ");
  await option("#", "Digit3", 51);
  await option("@", "KeyL", 76);
  await expectScreen(screen(page)).toMatch(/[❯%$#>] two #@$/m);
  await page.keyboard.press("Meta+ArrowLeft");
  await page.keyboard.type("one ");
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type(" three");
  await expectScreen(screen(page)).toMatch(/[❯%$#>] one two #@ three$/m);
  // ⌥ with a letter is a shortcut of the shell: one word back, and its first letter gone.
  await option("∫", "KeyB", 66);
  await page.keyboard.press("Control+d");
  await expectScreen(screen(page)).toMatch(/[❯%$#>] one two #@ hree *$/m);
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.press("Meta+Backspace");
  await expectScreen(screen(page)).toMatch(/[❯%$#>]\s*$/);
});

test("Shift+Enter begins a new line for an agent, and is Return for everything else", async ({ page }) => {
  test.skip(oldConsole, "The console that comes with Windows reads such keys itself.");
  const presses = async (title: string) => {
    await runFromBox(page, asks(test.info().outputDir, `${title}ready? `, "\r"));
    await expectScreen(screen(page)).toMatch(/ready\?\s*$/);
    await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
    await page.keyboard.press("Shift+Enter");
  };
  await presses("");
  await expectScreen(screen(page)).toContain('answer:"\\r"');
  await presses("\x1b]0;✳ Claude Code\x07");
  await expectScreen(screen(page)).toContain('answer:"\\u001b\\r"');
});

test("Ctrl+C copies a selection on Windows, and stops the program without one", async ({ page }) => {
  test.skip(!onWindows, "Elsewhere it always stops.");
  await page.evaluate(() => void Object.assign(navigator.clipboard, { writeText: async (text: string) => void Object.assign(window, { copied: text }) }));
  await runFromBox(page, program(`console.log("kingfisher"); setInterval(() => {}, 1000);`));
  await expectScreen(screen(page)).toMatch(/^kingfisher\s*$/m);
  const at = (await screenText(screen(page))).split("\n").findIndex((line) => line.startsWith("kingfisher"));
  const rows = (await screenText(screen(page))).split("\n").length;
  const area = (await screen(page).boundingBox())!;
  await screen(page).dblclick({ position: { x: 30, y: ((at + 0.5) * area.height) / rows } });
  await page.keyboard.press("Control+c");
  await expect.poll(() => page.evaluate(() => (window as { copied?: string }).copied)).toBe("kingfisher");
  await page.waitForTimeout(500);
  await expectScreen(screen(page)).toMatch(/kingfisher\s*$/);
  await page.keyboard.press("Control+c");
  await expectScreen(screen(page)).toMatch(/>\s*$/);
});
