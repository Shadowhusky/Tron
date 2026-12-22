import fs from "node:fs";
import path from "node:path";
import { expect, launchTron, quitTron, test, VERSION } from "../fixtures/app";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";

// Enter can be faster than Tron finds out whether there is such a program. The line waits then, and is no request.

test("a command runs that nobody knows yet, sent right after the start", async ({}, info) => { // eslint-disable-line no-empty-pattern
  const profile = info.outputPath("profile");
  const bin = path.join(profile, "home", "bin");
  fs.mkdirSync(bin, { recursive: true });
  const name = onWindows ? "kestrel.cmd" : "kestrel";
  fs.writeFileSync(path.join(bin, name), onWindows ? "@echo over the %1\r\n" : '#!/bin/sh\necho "over the $1"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal",
  }));
  const app = await launchTron(profile, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  try {
    const page = await app.firstWindow();
    const text = page.locator(sel.boxText);
    await text.fill("kestrel sea");
    await page.keyboard.press("Enter");
    await expect(text).toHaveValue("", { timeout: 300 });
    // Somebody who types on is not in its way, and what is sent next stays behind it.
    await text.fill("echo homeward");
    await page.keyboard.press("Enter");
    await text.fill("half a tho");
    const screen = page.locator(".xterm-screen").first();
    await expectScreen(screen, 30_000).toMatch(/^over the sea\s*$[^]*^homeward\s*$/m);
    await expect(text).toHaveValue("half a tho");
    await expect(page.locator(sel.box)).not.toContainText("Add a model to ask questions");
  } finally {
    await quitTron(app);
  }
});

test("a program that only another machine has is a command there", async ({ page }) => {
  test.skip(onWindows, "The other computer needs a Unix shell, and it is this one");
  const machine = await startMachine("$ ");
  machine.write("bin/kestrel", "#!/bin/sh\n");
  fs.chmodSync(machine.at("bin/kestrel"), 0o755);
  machine.write(".profile", 'PATH="$HOME/bin:$PATH"\n');
  await connectTo(page, machine.address);
  const text = page.locator(sel.boxText).locator("visible=true");
  const box = page.locator(sel.box).locator("visible=true");
  await text.click();
  await page.keyboard.type("kestrel list");
  await page.keyboard.press("Enter");
  await expect(text).toHaveValue("");
  await expect(box).not.toContainText("Add a model to ask questions");
  await text.fill("kestrel list again");
  await expect(box.locator(sel.key)).toHaveText("Run");
  // What neither knows is still a request.
  await text.fill("osprey list");
  await page.keyboard.press("Enter");
  await expect(box).toContainText("Add a model to ask questions");
  await expect(text).toHaveValue("osprey list");
  await machine.stop();
});
