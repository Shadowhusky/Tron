import fs from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel } from "../helpers/model";
import { goTo, makeProject } from "../helpers/project";
import { clickRow, expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";
import { onWindows } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";
import { typeInTerminal } from "../helpers/terminal";
import { expectTidy } from "../helpers/tidy";

// A path in a terminal is a click away from being edited, wherever that terminal is.

const shown = (page: Page, selector: string) => page.locator(selector).locator("visible=true");

async function type(page: Page, text: string) {
  const editor = shown(page, ".file .cm-content");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.type(text);
}
const save = (page: Page) => page.keyboard.press("ControlOrMeta+s");
const saveButton = (page: Page) => shown(page, ".file-save");

test("a file is opened at the line that was clicked, changed and saved", async ({ page }) => {
  const project = makeProject();
  await goTo(page, project.top);
  await typeInTerminal(page, `echo "src/cart.ts:10:3"`);
  await clickRow(page, "src/cart.ts");
  const menu = page.getByRole("menu", { name: "File" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Edit", "Edit beside this", /Show in/, "Copy path"]);
  await menu.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(shown(page, ".cm-activeLine, .cm-line").getByText("for (const item of cart.items)")).toBeVisible();
  await type(page, "// each one\n");
  await expect(saveButton(page)).toHaveText("Save");
  await save(page);
  await expect(saveButton(page)).toHaveText("Saved");
  expect(project.read("src/cart.ts")).toContain("  let sum = 0\n  // each one\n  for (const item");

  // Somebody else changed it meanwhile: nothing is lost without a question.
  await type(page, "// mine\n");
  project.write("src/cart.ts", "theirs\n");
  await save(page);
  await expect(shown(page, ".file .page-notice")).toContainText("Not saved. The file changed after you opened it.");
  expect(project.read("src/cart.ts")).toBe("theirs\n");
  await page.getByRole("button", { name: "Save mine" }).click();
  await expect.poll(() => project.read("src/cart.ts")).toContain("// mine");
  await project.clean();
});

test("a file that is gone is said to be gone", async ({ page }) => {
  const project = makeProject();
  await goTo(page, project.top);
  await typeInTerminal(page, `echo "src/cart.ts:10:3"`);
  await clickRow(page, "src/cart.ts");
  const show = page.getByRole("menuitem", { name: /^Show in/ });
  await expect(show).toBeVisible();
  await project.clean();
  // On Windows a file can be there for a moment after it was deleted.
  await expect.poll(() => project.read("src/cart.ts")).toBeNull();
  await show.click();
  await expect(page.getByText("cart.ts is not there any more.")).toBeVisible();
});

test("an open file follows what an agent writes, and keeps the place and what was typed", async ({ page }) => {
  const project = makeProject();
  await goTo(page, project.top);
  await typeInTerminal(page, `echo "src/cart.ts:10:3"`);
  await clickRow(page, "src/cart.ts");
  await page.getByRole("menuitem", { name: "Edit beside this" }).click();
  const editor = shown(page, ".file .cm-content");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Home");

  const printed = async (word: string) => {
    await shown(page, ".xterm-screen").click();
    await page.keyboard.type(`echo ${word}\n`);
    await expectScreen(shown(page, ".xterm-screen")).toMatch(new RegExp(`^${word}`, "m"));
  };
  const code = project.read("src/cart.ts")!;
  const theirs = `// Prices are whole cents.\n${code.replace("return sum - sum", "return sum - 2 * sum")}`;
  project.write("src/cart.ts", theirs);
  await printed("written");
  await expect(editor).toContainText("Prices are whole cents.");
  await expect(editor).toContainText("sum - 2 * sum");
  await expect(saveButton(page)).toHaveText("Saved");

  // Undo is for what was typed here, not for what somebody else wrote.
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(saveButton(page)).toHaveText("Saved");
  await page.keyboard.type("// each one\n");
  await expect(saveButton(page)).toHaveText("Save");
  project.write("src/cart.ts", "");
  await printed("emptied");
  await page.waitForTimeout(1200);
  await expect(editor).toContainText("Prices are whole cents.");
  await editor.focus();
  await save(page);
  await page.getByRole("button", { name: "Save mine" }).click();
  await expect.poll(() => project.read("src/cart.ts")).toBe(theirs.replace("for (const item", "// each one\n  for (const item"));
  await project.clean();
});

test.describe("over SSH", () => {
  test.skip(onWindows, "The other computer needs a Unix shell, and it is this one");

  test("a file is opened, changed and saved on the other computer, and never on this one", async ({ page }) => {
    const machine = await startMachine("deploy.conf:2: unknown word\n./logs\n$ ");
    machine.write("deploy.conf", "name = 'shop'\nport = \"80\"\n# \\d+ $HOME `date`\n");
    fs.chmodSync(machine.at("deploy.conf"), 0o640);
    machine.write("logs/today.log", "");
    await connectTo(page, machine.address);

    await clickRow(page, "./logs");
    const menu = page.getByRole("menu", { name: "File" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Copy path"]);
    await page.keyboard.press("Escape");

    await clickRow(page, "deploy.conf");
    await expect(menu.getByRole("menuitem")).toHaveText(["Edit", "Edit beside this", "Copy path"]);
    await menu.getByRole("menuitem", { name: "Edit beside this" }).click();
    await type(page, "host = 'it''s 价格 \\n'\n");
    await save(page);
    await expect(saveButton(page)).toHaveText("Saved");
    expect(machine.read("deploy.conf")).toBe("name = 'shop'\nhost = 'it''s 价格 \\n'\nport = \"80\"\n# \\d+ $HOME `date`\n");
    expect(fs.statSync(machine.at("deploy.conf")).mode & 0o777).toBe(0o640);

    // The connection is gone: what was typed stays, and nothing is written anywhere else.
    await type(page, "late = 1\n");
    const before = machine.read("deploy.conf");
    await machine.leave();
    await expect(page.getByRole("button", { name: "Reconnect", exact: true })).toBeVisible({ timeout: 15_000 });
    await shown(page, ".file .cm-content").click();
    await save(page);
    await expect(shown(page, ".file .page-notice")).toContainText("Not saved. The computer this file is on is not connected.");
    expect(machine.read("deploy.conf")).toBe(before);
    await expect(shown(page, ".file .cm-content")).toContainText("late = 1");
    await machine.stop();
  });

  test("the agent reads, writes and edits there, letter by letter", async ({ page }) => {
    const machine = await startMachine("$ ");
    const code = "const a = 'x';\nconst re = /\\d+/g;\nconsole.log(`$HOME \"${a}\"`, '价格');\n";
    machine.write("shop/price.js", "export const price = 1;\nexport const count = 1;\n");
    const at = (name: string) => machine.at(`shop/${name}`);
    const jobs: object[] = [
      { tool: "write_file", path: at("new/it's.js"), content: code },
      { tool: "edit_file", path: at("price.js"), search: "= 1;", replace: "= 2;" },
      { tool: "edit_file", path: at("price.js"), search: "price = 1;\nexport", replace: "price = 'two';\nexport" },
      { tool: "read_file", path: at("price.js") },
      { tool: "search_dir", path: machine.at("shop"), query: "/\\d+/g" },
      { tool: "list_dir", path: machine.at("shop") },
      { tool: "final_answer", content: "The price is two now." },
    ];
    const heard: string[] = [];
    const model = await startModel(["far-files"], (asked) => {
      if (!isAgentRequest(asked)) return "Price";
      heard.push(JSON.parse(asked).messages.map((message: { content: string }) => message.content).join("\n---\n"));
      return JSON.stringify(jobs[heard.length - 1]);
    });
    await useServer(page, model.address, "far-files");
    await connectTo(page, machine.address);
    const conversation = await submit(page, "Set the price to two and add a script that prints it.");
    for (const [title] of [["it's.js"], ["price.js"], ["price.js"]]) {
      await expect(page.locator(sel.approval)).toContainText(title);
      await expectTidy(page, "a question about a file on another machine");
      await page.waitForTimeout(600); // a press right after the question came up does not count
      await page.locator(sel.approvalAllow).click();
      await expect(page.locator(sel.approval).getByText(title)).toBeHidden();
    }
    await expect(conversation).toContainText("The price is two now.");
    expect(machine.read("shop/new/it's.js")).toBe(code);
    expect(machine.read("shop/price.js")).toBe("export const price = 'two';\nexport const count = 1;\n");
    expect(heard[2]).toMatch(/2 times \(lines 1, 2\), and nothing was changed/);
    expect(heard[4]).toContain("\n---\nexport const price = 'two';\nexport const count = 1;\n");
    expect(heard[5]).toContain(`${at("new/it's.js")}:2: const re = /\\d+/g;`);
    expect(heard[6]).toMatch(/\[DIR\] \tnew\n\[FILE\]\tprice\.js/);
    model.stop();
    await machine.stop();
  });
});
