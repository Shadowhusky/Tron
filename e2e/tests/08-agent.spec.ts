import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel } from "../helpers/model";
import { screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

test.describe("Agent with a live provider", () => {
  test.skip(!process.env.TEST_PROVIDER, "Set TEST_PROVIDER and TEST_MODEL for live checks");

  test("an answer survives closing the conversation and can be cleared", async ({ page }) => {
    const conversation = await submit(page, "What is 2 + 2? Reply only with the digit.", "ask");
    await expect(conversation).toContainText("4", { timeout: 45_000 });
    await page.locator(sel.toggleConversation).click();
    await expect(conversation).toBeHidden();
    await page.locator(sel.toggleConversation).click();
    await expect(conversation).toContainText("4");
    await page.locator(sel.newConversation).click();
    await expect(conversation).not.toContainText("What is 2 + 2?");
  });

  test("the agent runs an approved command and reports what it saw", async ({ page }) => {
    test.setTimeout(270_000);
    const conversation = await submit(page, "Use execute_command to run exactly 'pwd' once in the shell. Return the observed directory in your final answer.");
    const approval = page.locator(sel.approval);
    await expect(approval).toBeVisible({ timeout: 195_000 });
    // Never authorize arbitrary output from the live model.
    await expect(approval.getByText("pwd", { exact: true })).toBeVisible();
    await page.waitForTimeout(600);
    await page.locator(sel.approvalAllow).click();
    await expect(conversation).toContainText("/", { timeout: 60_000 });
  });
});

test.describe("Agent controls", () => {
  let model: Awaited<ReturnType<typeof startModel>>;
  test.beforeEach(async ({ page }) => {
    let turns = 0;
    model = await startModel(["controls-test"], (asked) => {
      if (asked.includes("theory of relativity")) return undefined;
      if (!isAgentRequest(asked)) return "Control";
      return JSON.stringify(++turns === 1 ? { tool: "execute_command", command: "echo TRON_DENIED" } : { tool: "final_answer", content: "Understood." });
    });
    await useServer(page, model.address, "controls-test");
  });
  test.afterEach(() => model.stop());

  test("a refused command never runs", async ({ page }) => {
    const conversation = await submit(page, "Echo TRON_DENIED in the current shell.");
    const approval = page.locator(sel.approval);
    await expect(approval).toBeVisible();
    await page.locator(sel.approvalDeny).click();
    await expect(approval).toBeHidden();
    await expect(conversation).toContainText("Understood.");
    expect(await screenText(page.locator(".xterm-screen").first())).not.toContain("TRON_DENIED");
  });

  test("what is sent while the agent works waits its turn, and stopping keeps it", async ({ page }) => {
    await submit(page, "Explain the theory of relativity in detail");
    await expect(page.locator(sel.key)).toHaveText("Stop");
    await page.locator(sel.boxText).fill("and then quantum mechanics");
    await expect(page.locator(sel.key)).toHaveText("Queue");
    await page.locator(sel.boxText).press("Enter");
    await expect(page.locator(sel.queued)).toContainText("quantum mechanics");
    await page.locator(sel.key).click();
    await expect(page.locator(sel.key)).not.toHaveText("Stop");
    await expect(page.locator(sel.queued)).toContainText("quantum mechanics");
  });
});
