import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";

async function submit(
  page: Page,
  prompt: string,
  mode: "Agent" | "Ask" | "Plan" = "Agent",
) {
  const dock = page.getByRole("complementary", { name: "Tron Agent" });
  const selector = dock.getByLabel("Assistant mode");
  if ((await selector.innerText()).trim() !== mode) {
    await selector.click();
    await page
      .getByRole("button", { name: new RegExp("^" + mode + "\\b") })
      .click();
  }
  await expect(selector).toHaveText(mode);
  const input = dock.getByLabel("Ask Tron", { exact: true });
  await input.fill(prompt);
  await input.press("Enter");
  await expect(dock.getByTestId("agent-overlay")).toBeVisible();
  return dock;
}

test.describe("Agent workspace with a live provider", () => {
  test.skip(
    !process.env.TEST_PROVIDER,
    "Set TEST_PROVIDER and TEST_MODEL for live checks",
  );

  test.beforeEach(async ({ page }) => {
    const model = process.env.TEST_MODEL?.split("/").pop();
    const dock = page.getByRole("complementary", { name: "Tron Agent" });
    if (model)
      await expect(dock.getByTestId("model-selector")).toContainText(model);
  });

  test("submitting a prompt opens the agent and its status", async ({
    page,
  }) => {
    const dock = await submit(page, "What is 2 + 2?", "Ask");
    await expect(dock.getByTestId("agent-status")).toBeVisible();
  });

  test("a finished answer survives closing and reopening the dock and can be cleared", async ({
    page,
  }) => {
    const dock = await submit(
      page,
      "What is 2 + 2? Reply only with the digit.",
      "Ask",
    );
    await expect(dock.getByTestId("agent-status")).toHaveText("Answered", {
      timeout: 45000,
    });
    await expect(dock.getByTestId("agent-overlay")).toContainText("4");
    await dock.getByTestId("agent-minimize").click();
    await expect(dock).toBeHidden();
    await page.locator(".agent-toggle").click();
    await expect(dock.getByTestId("agent-status")).toHaveText("Answered");
    await dock.getByTestId("agent-clear").click();
    await expect(dock.getByTestId("agent-overlay")).toBeHidden();
  });

  test("Ask suggests a command and leaves the shell unchanged", async ({
    page,
  }) => {
    const dock = await submit(
      page,
      "How do I list all hidden files? Show just the ls command in a fenced shell code block.",
      "Ask",
    );
    await expect(dock.getByTestId("agent-status")).toHaveText("Answered", {
      timeout: 45000,
    });
    await expect(dock.getByTestId("agent-overlay")).toContainText(
      /ls\s+-[a-zA-Z]*[aA]/,
    );
    await expect(page.getByTestId("smart-input-textarea")).toHaveValue("");
  });

  test("Agent executes a reviewed command and reports the observed result", async ({
    page,
  }) => {
    test.setTimeout(270_000);
    const dock = await submit(
      page,
      "Use execute_command to run exactly 'pwd' once in the shell. Return the observed directory in your final answer.",
    );
    const approval = page.getByTestId("permission-modal");
    await expect(approval).toBeVisible({ timeout: 195_000 });
    // Never authorize arbitrary output from the live model.
    await expect(approval.getByText("pwd", { exact: true })).toBeVisible();
    await page.getByTestId("permission-allow").click();
    await expect(dock.getByTestId("agent-status")).toHaveText(
      "Task Completed",
      { timeout: 60_000 },
    );
    await expect(dock.getByTestId("agent-overlay")).toContainText("/");
  });
});

// Force a specific response or pause. The real dock and PTY remain connected.
test.describe("Agent controls", () => {
  test.beforeEach(async ({ page }) => {
    const address = "http://127.0.0.1:17993";
    let turns = 0;
    await page.route(address + "/v1/**", async (route) => {
      if (route.request().url().endsWith("/models"))
        return route.fulfill({ json: { data: [{ id: "controls-test" }] } });
      const request = route.request().postData() || "";
      if (request.includes("theory of relativity")) {
        // Leave the request pending until the app cancels it.
        return;
      }
      const agent = request.length > 2500;
      const content = agent
        ? JSON.stringify(
            ++turns === 1
              ? { tool: "execute_command", command: "echo TRON_DENIED" }
              : { tool: "final_answer", content: "Command denied." },
          )
        : "Control";
      await route.fulfill({
        contentType: "text/event-stream",
        body:
          "data: " +
          JSON.stringify({
            choices: [{ delta: { content }, finish_reason: "stop" }],
          }) +
          "\n\ndata: [DONE]\n\n",
      });
    });
    await page.getByTestId("tab-settings").click();
    await page.getByTestId("provider-select").selectOption("openai-compat");
    await page.getByTestId("base-url-input").fill(address);
    await page.getByTestId("custom-model-input").fill("controls-test");
    await page.getByTestId("save-provider").click();
    await expect(page.getByTestId("test-status")).toContainText("Saved");
    await page.locator(".workspace-tab").first().click();
  });
  test("a requested command can be denied before execution", async ({
    page,
  }) => {
    await submit(
      page,
      'Use the execute_command tool to run exactly "echo TRON_DENIED" in the current shell. Do not infer the result.',
    );
    const modal = page.getByTestId("permission-modal");
    await expect(modal).toBeVisible({ timeout: 45000 });
    await expect(modal.getByTestId("permission-allow")).toBeVisible();
    await modal.getByTestId("permission-deny").click();
    await expect(modal).toBeHidden();
    await expect(page.locator(".xterm-screen").first()).not.toContainText(
      "TRON_DENIED",
    );
  });

  test("stop cancels an active request", async ({ page }) => {
    const dock = await submit(
      page,
      "Explain the theory of relativity in detail",
    );
    await dock.getByTitle("Stop agent").click();
    await expect(dock.getByTitle("Stop agent")).toBeHidden();
    await expect(dock.getByTestId("agent-status")).toHaveText(
      /Stopped|Task Aborted/,
    );
  });
});
