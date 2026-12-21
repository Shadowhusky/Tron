import fs from "node:fs";
import path from "node:path";
import { test, expect, launchTron, quitTron } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { installClis } from "../helpers/cli";
import { isAgentRequest, startModel } from "../helpers/model";
import { goTo, makeProject } from "../helpers/project";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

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
    { tool: "execute_command", command: "rm old.txt && printf 'Prices are in cents.\\n' > notes.md" },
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
    installClis(path.join(profile, "home"));
    const ai = { provider, model: "default" };
    fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
      configured: true, tutorialCompleted: true, webServer: { enabled: false }, autoUpdate: false, ai, providerConfigs: { [provider]: ai },
    }));
    const app = await launchTron(profile);
    try {
      const page = await app.firstWindow();
      await goTo(page, project.top);
      const steps = [{ write: project.at("src/total.ts"), content: "export const total = 1" }, { run: "rm old.txt" }];
      const conversation = await submit(page, `Tidy up. DO:${JSON.stringify(steps)}`);
      await expect(conversation).toContainText("That is done.");
      await expect(conversation.locator(".made")).toContainText("2 files changed+1 −1");
      expect([project.read("src/total.ts"), project.read("old.txt")]).toEqual(["export const total = 1", null]);

      await conversation.getByRole("button", { name: "Undo" }).click();
      await expect(conversation.locator(".made")).toContainText("2 files put back");
      expect([project.read("src/total.ts"), project.read("old.txt")]).toEqual([null, "Not needed\n"]);
    } finally {
      await quitTron(app);
      fs.rmSync(profile, { recursive: true, force: true });
    }
  });
}
