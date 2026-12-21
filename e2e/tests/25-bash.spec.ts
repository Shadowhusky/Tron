import { test, expect } from "../fixtures/app";
import { startModel } from "../helpers/model";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";
import { typeInTerminal } from "../helpers/terminal";

test.use({ appEnv: { SHELL: "/bin/bash", BASH_SILENCE_DEPRECATION_WARNING: "1" } });

test("bash tells Tron about each command: a failure is offered to the model and ⌘↑ goes back to it", async ({ page }) => {
  const model = await startModel(["project-test"], (request) =>
    request.includes("A command failed") ? "COMMAND: ls -la\nTEXT: The file is not there." : "OK",
  );
  const hint = page.locator(".composer-hint");
  const topRow = page.locator(".xterm-rows > div").first();
  const line = "seq 1 200; ls nowhere-to-be-found";
  try {
    await useServer(page, model.address, "project-test");
    expect(await page.evaluate(() => window.electron!.ipcRenderer.getSystemInfo())).toMatchObject({ shell: "bash" });
    await expect(hint).toContainText("Type a command");

    await typeInTerminal(page, line);
    await expect(hint).toContainText("Have project-test fix it");
    await expect(page.locator(".xterm-rows")).toContainText("No such file");
    await expect(topRow).not.toContainText(line);

    await page.locator(sel.boxText).press(process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Shift+ArrowUp");
    await expect(topRow).toContainText(line);
  } finally {
    model.stop();
  }
});
