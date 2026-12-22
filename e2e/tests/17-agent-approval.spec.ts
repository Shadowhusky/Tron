import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel } from "../helpers/model";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

let model: Awaited<ReturnType<typeof startModel>> | undefined;
test.afterEach(() => model?.stop());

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
  // Nothing but the command, so nothing else gets into the history of the shell.
  const printed = await page.evaluate((id) => window.electron!.ipcRenderer.getHistory(id), await firstSession(page));
  expect(printed).toMatch(/TronBlockStart;\d+;\d+;pwd\x07/); // eslint-disable-line no-control-regex
});

test("the key of a risky command is red, also under the pointer and when it asks again", async ({ page }) => {
  const id = await firstSession(page);
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (id) => (window as any).__agentStore.updateState(id, { isAgentRunning: true, pendingCommand: "rm -rf ./build", pendingKind: "command", permissionResolve: () => {} }),
    id,
  );
  const key = page.locator(sel.approvalAllow);
  const isRed = () =>
    key.evaluate((el) => {
      const brush = document.createElement("canvas").getContext("2d")!;
      brush.fillStyle = getComputedStyle(el).backgroundColor;
      brush.fillRect(0, 0, 1, 1);
      const [red, green, blue] = brush.getImageData(0, 0, 1, 1).data;
      return red > 2 * green && red > 2 * blue;
    });
  await expect.poll(isRed).toBe(true);
  await key.hover();
  await page.waitForTimeout(600);
  expect(await isRed()).toBe(true);
  await key.click();
  await expect(key).toHaveText("Yes, run");
  await page.waitForTimeout(200);
  expect(await isRed()).toBe(true);
});
