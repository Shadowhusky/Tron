import { test, expect } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { startModel } from "../helpers/model";
import { sel } from "../helpers/selectors";
import { expectScreen, screenText } from "../helpers/screen";
import { useServer } from "../helpers/settings";
import { onWindows } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";

test.use({ appEnv: { SHELL: "/bin/bash", BASH_SILENCE_DEPRECATION_WARNING: "1" } });
test.skip(onWindows, "Tron starts PowerShell on Windows.");

test("bash tells Tron about each command: a failure is offered to the model and ⌘↑ goes back to it", async ({ page }) => {
  const model = await startModel(["project-test"], (request) =>
    request.includes("A command failed") ? "COMMAND: ls -la\nTEXT: The file is not there." : "OK",
  );
  const hint = page.locator(".composer-hint");
  const terminal = page.locator(".xterm-screen").first();
  const topRow = async () => (await screenText(terminal)).split("\n")[0];
  const line = "seq 1 200; ls nowhere-to-be-found";
  try {
    await useServer(page, model.address, "project-test");
    expect(await page.evaluate(() => window.electron!.ipcRenderer.getSystemInfo())).toMatchObject({ shell: "bash" });
    await expect(hint).toContainText("Type a command");

    await typeInTerminal(page, line);
    await expect(hint).toContainText("Have project-test fix it");
    await expectScreen(terminal).toContain("No such file");
    expect(await topRow()).not.toContain(line);

    await page.locator(sel.boxText).press(keyOf("jumpPrevCommand"));
    await expect.poll(topRow).toContain(line);
  } finally {
    model.stop();
  }
});
