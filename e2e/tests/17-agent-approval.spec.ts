import { test, expect } from "../fixtures/app";

// Exercise the actual PTY and approval UI with a deterministic local provider.
test("Agent waits for approval and runs exactly one command in an idle shell", async ({
  page,
}) => {
  let turns = 0;
  const address = "http://127.0.0.1:17991";
  await page.route(address + "/v1/**", async (route) => {
    const request = route.request();
    if (request.url().endsWith("/models"))
      return route.fulfill({ json: { data: [{ id: "approval-test" }] } });
    const agentPrompt = JSON.stringify(request.postDataJSON()).length > 2500;
    if (agentPrompt) turns++;
    const content = agentPrompt
      ? JSON.stringify(
          turns === 1
            ? { tool: "execute_command", command: "pwd" }
            : {
                tool: "final_answer",
                content: "Verified the directory using pwd.",
              },
        )
      : "Directory";
    const response = {
      choices: [{ delta: { content }, finish_reason: "stop" }],
    };
    await route.fulfill({
      contentType: "text/event-stream",
      body: "data: " + JSON.stringify(response) + "\n\ndata: [DONE]\n\n",
    });
  });
  await page.getByTestId("tab-settings").click();
  await page.getByTestId("provider-select").selectOption("openai-compat");
  await page.getByTestId("base-url-input").fill(address);
  await page.getByTestId("custom-model-input").fill("approval-test");
  await page.getByTestId("save-provider").click();
  await page.locator(".workspace-tab").first().click();
  const dock = page.getByRole("complementary", { name: "Tron Agent" });
  await expect(dock.getByTestId("model-selector")).toContainText(
    "approval-test",
  );
  const composer = dock.getByLabel("Ask Tron", { exact: true });
  await composer.fill(
    "Use pwd to check my working directory and report the result.",
  );
  await composer.press("Enter");
  const approval = page.getByTestId("permission-modal");
  await expect(approval.getByText("pwd", { exact: true })).toBeVisible();
  expect(turns).toBe(1);
  await expect(page.locator(".xterm-screen").first()).not.toContainText("pwd");
  await page.getByTestId("permission-allow").click();
  await expect(dock).toContainText("Verified the directory using pwd.");
  await expect(dock).not.toContainText("Agent is thinking...");
  expect(turns).toBe(2);
});
