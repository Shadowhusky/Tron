import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel } from "../helpers/model";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

let model: Awaited<ReturnType<typeof startModel>>;
test.afterEach(() => model.stop());

// Exercise the actual PTY and approval UI with a deterministic local provider.
test("the agent waits for a yes and runs exactly one command in an idle shell", async ({ page }) => {
  let turns = 0;
  model = await startModel(["approval-test"], (asked) => {
    if (!isAgentRequest(asked)) return "Directory";
    return JSON.stringify(++turns === 1 ? { tool: "execute_command", command: "pwd" } : { tool: "final_answer", content: "Verified the directory." });
  });
  await useServer(page, model.address, "approval-test");
  const conversation = await submit(page, "Check my working directory and report the result.");
  const approval = page.locator(sel.approval);
  await expect(approval.getByText("pwd", { exact: true })).toBeVisible();
  expect(turns).toBe(1);
  expect(await screenText(page.locator(".xterm-screen").first())).not.toContain("pwd");
  // A press right after the question appears was meant for something else.
  await page.waitForTimeout(600);
  await page.locator(sel.approvalAllow).click();
  await expect(conversation).toContainText("Verified the directory.");
  await expectScreen(page.locator(".xterm-screen").first()).toContain("pwd");
  expect(turns).toBe(2);
});
