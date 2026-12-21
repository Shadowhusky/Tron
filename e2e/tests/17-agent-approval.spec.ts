import { test, expect } from "../fixtures/app";
import { isAgentRequest, reply, submit } from "../helpers/agent";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

// Exercise the actual PTY and approval UI with a deterministic local provider.
test("the agent waits for a yes and runs exactly one command in an idle shell", async ({ page }) => {
  let turns = 0;
  const address = "http://127.0.0.1:17991";
  await page.route(address + "/v1/**", (route) => {
    if (route.request().url().endsWith("/models")) return route.fulfill({ json: { data: [{ id: "approval-test" }] } });
    if (!isAgentRequest(route)) return reply(route, "Directory");
    return reply(route, JSON.stringify(++turns === 1 ? { tool: "execute_command", command: "pwd" } : { tool: "final_answer", content: "Verified the directory." }));
  });
  await useServer(page, address, "approval-test");
  const conversation = await submit(page, "Check my working directory and report the result.");
  const approval = page.locator(sel.approval);
  await expect(approval.getByText("pwd", { exact: true })).toBeVisible();
  expect(turns).toBe(1);
  await expect(page.locator(".xterm-screen").first()).not.toContainText("pwd");
  // A press right after the question appears was meant for something else.
  await page.waitForTimeout(600);
  await page.locator(sel.approvalAllow).click();
  await expect(conversation).toContainText("Verified the directory.");
  await expect(page.locator(".xterm-screen").first()).toContainText("pwd");
  expect(turns).toBe(2);
});
