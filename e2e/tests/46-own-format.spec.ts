import { expect, test } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel } from "../helpers/model";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

// Many models write a tool call in the format they were trained on, whatever they are asked for.

const call = (tool: string, key: string, value: string) =>
  `<｜DSML｜tool_calls>\n<｜DSML｜invoke name="${tool}">\n<｜DSML｜parameter name="${key}" string="true">${value}</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜tool_calls>`;

test("a model that writes its calls in a format of its own gets its work done", async ({ page }) => {
  const replies = [
    call("execute_command", "command", "echo '[k]ingfisher'"),
    // The start of this one is lost on the way, so there is nothing that could be done or shown.
    `[c]url' | head -5</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜tool_calls>`,
    call("final_answer", "content", "The bird is there."),
  ];
  const heard: string[] = [];
  const model = await startModel(["own-format"], (asked) => {
    if (!isAgentRequest(asked)) return "Bird";
    heard.push(asked);
    return replies[heard.length - 1];
  });
  try {
    await useServer(page, model.address, "own-format");
    const conversation = await submit(page, "look for the bird");
    const approval = page.locator(sel.approval);
    await expect(approval).toContainText("echo '[k]ingfisher'");
    await page.waitForTimeout(600); // a press right after the question came up does not count
    await page.locator(sel.approvalAllow).click();
    await expect(conversation).toContainText("The bird is there.");
    expect(heard).toHaveLength(3);
    expect(heard[1]).toContain("[k]ingfisher");
    await expect(conversation).not.toContainText("DSML");
    await expect(conversation).not.toContainText("[c]url");
  } finally {
    model.stop();
  }
});
