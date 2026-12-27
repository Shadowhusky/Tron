import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { installClis } from "../helpers/cli";
import { isAgentRequest, startModel } from "../helpers/model";
import { goTo, makeProject } from "../helpers/project";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";
import { onWindows, removeFolder } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";
import { expectTidy } from "../helpers/tidy";

let model: Awaited<ReturnType<typeof startModel>> | undefined;
let project: ReturnType<typeof makeProject>;
test.beforeEach(() => {
  project = makeProject();
});
test.afterEach(() => {
  model?.stop();
  model = undefined;
  project.clean();
});

/** An agent that takes these steps, one after the other, and then says what it did. */
async function startAgent(steps: object[]) {
  let turn = 0;
  model = await startModel(["changes-test"], (asked) => {
    if (!isAgentRequest(asked)) return "Checkout";
    return JSON.stringify(steps[turn++] ?? { tool: "final_answer", content: "The total is right now." });
  });
  return model.address;
}

test("a request that changed files can be taken back and brought again", async ({ page }) => {
  const steps = [
    { tool: "write_file", path: project.at("src/total.ts"), content: "export const total = 1\n" },
    { tool: "execute_command", command: onWindows ? 'rm old.txt; [IO.File]::WriteAllText("$PWD\\notes.md", "Prices are in cents.`n")' : "rm old.txt && printf 'Prices are in cents.\\n' > notes.md" },
  ];
  await useServer(page, await startAgent(steps), "changes-test");
  await goTo(page, project.top);
  project.write("notes.md", "Edited by hand before.\n");

  const conversation = await submit(page, "The total in the cart is off by a cent. Fix it.");
  for (const step of steps) {
    await expect(page.locator(sel.approval)).toContainText(step.path ? "total.ts" : "old.txt");
    // A press right after the question appears was meant for something else.
    await page.waitForTimeout(600);
    await page.locator(sel.approvalAllow).click();
  }
  await expect(conversation).toContainText("The total is right now.");
  await expect(conversation.locator(".made")).toContainText("3 files changed+2 −2");
  expect([project.read("src/total.ts"), project.read("old.txt"), project.read("notes.md")]).toEqual(["export const total = 1\n", null, "Prices are in cents.\n"]);

  await conversation.getByRole("button", { name: "Undo" }).click();
  await expect(conversation.locator(".made")).toContainText("3 files put back");
  expect([project.read("src/total.ts"), project.read("old.txt"), project.read("notes.md")]).toEqual([null, "Not needed\n", "Edited by hand before.\n"]);

  await conversation.getByRole("button", { name: "Redo" }).click();
  await expect(conversation.locator(".made")).toContainText("3 files changed");
  expect(project.read("notes.md")).toBe("Prices are in cents.\n");

  project.write("notes.md", "Edited by hand after.\n");
  await conversation.getByRole("button", { name: "Undo" }).click();
  await expect(conversation.locator(".made")).toContainText("2 files put back");
  await expect(conversation).toContainText("notes.md was edited after this request, so it stays as it is.");
  expect(project.read("notes.md")).toBe("Edited by hand after.\n");

  // It is still known after the page was loaded again.
  await page.reload();
  await expect(page.locator(".made")).toContainText("2 files put back");
});

for (const provider of ["claude-code", "codex-cli"]) {
  test(`what ${provider} did can be taken back`, async () => {
    const profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
    const { env } = installClis(path.join(profile, "home"));
    const ai = { provider, model: "default" };
    fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
      configured: true, tutorialCompleted: true, webServer: { enabled: false }, lastVersion: VERSION, ai, providerConfigs: { [provider]: ai },
    }));
    const app = await launchTron(profile, env);
    try {
      const page = await app.firstWindow();
      await goTo(page, project.top);
      const steps = [{ write: project.at("src/total.ts"), content: "export const total = 1" }, { run: onWindows ? "del old.txt" : "rm old.txt" }];
      const conversation = await submit(page, `Tidy up. DO:${JSON.stringify(steps)}`);
      await expect(conversation).toContainText("That is done.");
      await expect(conversation.locator(".made")).toContainText("2 files changed+1 −1");
      expect([project.read("src/total.ts"), project.read("old.txt")]).toEqual(["export const total = 1", null]);

      await conversation.getByRole("button", { name: "Undo" }).click();
      await expect(conversation.locator(".made")).toContainText("2 files put back");
      expect([project.read("src/total.ts"), project.read("old.txt")]).toEqual([null, "Not needed\n"]);

      // Asked for an answer only, it cannot change anything.
      await submit(page, `What would you do? DO:${JSON.stringify(steps)}`, "ask");
      await expect(conversation.locator(".answer")).toHaveCount(2);
      expect([project.read("src/total.ts"), project.read("old.txt")]).toEqual([null, "Not needed\n"]);
    } finally {
      await quitTron(app);
      removeFolder(profile);
    }
  });
}

/** Changes of every kind that has to look right: Chinese names, a file that is not text, a long line, no new line at the end. */
function change() {
  project.write("src/cart.ts", project.read("src/cart.ts")!.replace("  let sum = 0\n", "  let sum = 0 // cents\n"));
  project.write("价格/说明.md", "价格以分计算。\n");
  fs.writeFileSync(project.at("logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 1, 2, 3]));
  project.write("wide.txt", `${"a long line, ".repeat(60)}end\n`);
  project.write("notes.md", "Prices are in cents.");
}

/** Opens the changes from the number in the head and marks the line with this text. */
async function comment(page: Page, line: string, text: string) {
  const count = page.getByTestId("change-count");
  await expect(count).toHaveText("+4 −2");
  await count.click();
  const sheet = page.getByTestId("changes");
  await sheet.locator(".change-line", { hasText: line }).click();
  await expect(page.getByTestId("marked-lines")).toContainText("cart.ts 9");
  await page.locator(sel.boxText).fill(text);
  await expect(page.locator(sel.key)).toHaveText("Add");
  await page.locator(sel.boxText).press("Enter");
  await expect(sheet.locator(".change-note")).toHaveText(text);
  return sheet;
}

test("the head says on which branch an agent goes on, while there is no prompt that would tell", async ({ page }) => {
  await goTo(page, project.top);
  const branch = page.getByTestId("pane-branch");
  await expect(branch).toHaveText("main");
  // Whatever runs here goes on until somebody ends it.
  await typeInTerminal(page, onWindows ? "git switch -qc fix/total; Read-Host" : "git switch -qc fix/total; cat");
  await expect.poll(() => project.git("branch", "--show-current").trim(), { timeout: 15_000 }).toBe("fix/total");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(branch).toHaveText("fix/total");
});

test("changes are read in the place of the conversation, and a comment goes to the agent", async ({ page }) => {
  const asked: string[] = [];
  model = await startModel(["changes-test"], (request) => {
    if (!isAgentRequest(request)) return "Checkout";
    asked.push(request);
    return JSON.stringify({ tool: "final_answer", content: "It counts in cents now." });
  });
  await useServer(page, model.address, "changes-test");
  await goTo(page, project.top);
  change();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  const sheet = await comment(page, "let sum = 0 // cents", "Say why in a comment.");
  await expect(sheet.locator(".change-name", { hasText: "说明.md" })).toContainText("价格/");
  // The press on a line may have scrolled, and only what is near is drawn.
  await sheet.locator(".changes-scroll").evaluate((list) => list.scrollTo(0, 0));
  await expect(sheet.locator(".change-file", { hasText: "logo.png" })).toBeVisible();
  await expect(sheet).toContainText("A file that is not text");
  await expect(sheet).toContainText("No new line at the end of the file");
  const wide = sheet.locator(".change-line", { hasText: "a long line" });
  expect((await wide.boundingBox())!.height).toBeGreaterThan(40);
  expect(await sheet.locator(".changes-scroll").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);

  await expect(page.locator(sel.key)).toHaveText("Send");
  await expect(page.locator(sel.boxText)).toHaveAttribute("aria-label", "Send 1 comment to changes-test");
  await page.locator(sel.boxText).press("Enter");
  const conversation = page.locator(sel.conversation);
  await expect(conversation).toContainText("It counts in cents now.");
  await expect(sheet).toBeHidden();
  await expect(conversation.locator(".thread-head").last()).toHaveText("Say why in a comment.");
  expect(asked.at(-1)).toContain("Address these comments on the changes:");
  expect(asked.at(-1)).toContain("src/cart.ts, line 9");
  expect(asked.at(-1)).toContain("Say why in a comment.");

  await page.getByTestId("change-count").click();
  await expect(page.getByTestId("changes")).toBeVisible();
  await page.getByTestId("changes-close").click();
  await expect(page.getByTestId("changes")).toBeHidden();
  await expect(conversation).toContainText("It counts in cents now.");
});

test("comments go to a Claude Code in the terminal as one paste", async ({ page, electronApp }) => {
  const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
  const { start } = installClis(home);
  change();
  await goTo(page, project.top);
  await typeInTerminal(page, start("claude"));
  await expectScreen(page.locator(".xterm-screen").first()).toContain("Welcome to Claude Code");

  await comment(page, "let sum = 0 // cents", "Say why in a comment.");
  await expect(page.locator(sel.boxText)).toHaveAttribute("aria-label", "Send 1 comment to Claude Code");
  await page.locator(sel.boxText).press("Enter");
  // The place of the conversation was closed before, so it closes again.
  await expect(page.getByTestId("change-count")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('[data-sheet="thread"]')).toHaveAttribute("inert", "");
  const typed = path.join(home, "bin", "claude-typed.log");
  await expect.poll(() => fs.existsSync(typed) && fs.readFileSync(typed, "utf8")).toMatch(/\r$/);
  const sent = fs.readFileSync(typed, "utf8");
  expect(sent.startsWith("\x1b[200~Address these comments on the changes:")).toBe(true);
  expect(sent.endsWith("\x1b[201~\r")).toBe(true);
  expect(sent).toContain("Say why in a comment.");
  expect(sent).not.toContain("\n");
});

test("work goes on in a copy, comes back all at once or not at all, and the copy can be thrown away", async ({ page }) => {
  project.write("draft.md", "Not committed.\n");
  await goTo(page, project.top);
  const shown = (id: string) => page.locator(`[data-testid="${id}"]:visible`);
  const branch = shown("pane-branch");
  await expect(branch).toHaveText("main");
  await expect(shown("change-count")).toHaveText("+1");
  await branch.click();
  await expect(page.getByRole("menu")).toContainText("A second folder on its own branch.");
  await page.getByTestId("make-copy").click();

  await expect(page.locator(".toast", { hasText: "Changes not yet committed stayed in the original." })).toBeVisible();
  await expect(shown("pane-name")).toHaveText("checkout copy");
  await expect(shown("cwd-display")).toHaveText(/^Copy of .+checkout$/);
  await expect(branch).toHaveText("main-copy");
  const copy = project.git("worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice(9)).map((top) => path.normalize(top)).find((top) => top !== project.top)!;
  const cart = path.join(copy, "src/cart.ts");
  // Without the end of the line, which git may have written in its own way.
  fs.writeFileSync(cart, fs.readFileSync(cart, "utf8").replace("  let sum = 0", "  let sum = 0 // cents"));
  fs.writeFileSync(path.join(copy, "new.txt"), "Made in the copy.\n");

  await branch.click();
  await page.getByTestId("bring-back").click();
  const brought = page.locator(".notice", { hasText: "brought back" });
  await expect(brought).toContainText("checkout copy2 files brought back");
  expect([project.read("new.txt"), project.read("src/cart.ts")?.includes("// cents")]).toEqual(["Made in the copy.\n", true]);
  await brought.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast", { hasText: "2 files taken back." })).toBeVisible();
  expect([project.read("new.txt"), project.read("src/cart.ts")?.includes("// cents")]).toEqual([null, false]);

  project.write("src/cart.ts", project.read("src/cart.ts")!.replace("  let sum = 0\n", "  let sum = 0 // euros\n"));
  await branch.click();
  await page.getByTestId("bring-back").click();
  await expect(page.locator(".notice", { hasText: "Nothing was brought back." })).toContainText("cart.ts was changed in both places.");
  expect([project.read("new.txt"), project.read("src/cart.ts")?.includes("// euros")]).toEqual([null, true]);

  await branch.click();
  await page.getByRole("menuitem", { name: "Go to the original" }).click();
  await expect(shown("pane-name")).toHaveText("checkout");
  await branch.click();
  await expect(page.getByRole("menuitem", { name: /checkout copy/ })).toBeVisible();
  await expectTidy(page, "the copies of a project");
  await page.getByRole("menuitem", { name: /checkout copy/ }).click();
  await expect(shown("pane-name")).toHaveText("checkout copy");

  await branch.click();
  await page.getByTestId("throw-away").click();
  await expect(page.getByRole("dialog")).toContainText(/(cart\.ts and new\.txt|new\.txt and cart\.ts) are only in this copy\./);
  await expectTidy(page, "a question before a copy is thrown away");
  await page.getByTestId("confirm-throw-away").click();
  await expect(page.locator(".toast", { hasText: "checkout copy was thrown away." })).toBeVisible();
  await expect(shown("pane-name")).toHaveText("checkout");
  await expect.poll(() => fs.existsSync(copy)).toBe(false);
  expect(project.git("branch", "--list").trim()).toBe("* main");
  expect(project.read("src/cart.ts")).toContain("// euros");
});
