import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { test, expect, launchTron, quitTron } from "../fixtures/app";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";

// Programs that speak the Program Status Protocol (OSC 7501) say themselves whether they work or wait for someone.

/** Reports each line that starts with `state=`, and prints every other line. */
const REPORTER = String.raw`bash -c 'stty -echo; while read -r s; do case $s in state=*) printf "\e]7501;%s\a" "$s";; *) echo "$s";; esac; done'`;
const ANSWER = String.raw`answer:$'\E]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\E'`;

/** A profile whose notices stay inside the hidden window. */
function quietProfile() {
  const profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, autoUpdate: false, theme: "dark", viewMode: "terminal",
  }));
  return profile;
}

async function opened(app: ElectronApplication) {
  const page = await app.firstWindow();
  await expect(page.locator(".xterm-screen")).toBeVisible({ timeout: 15_000 });
  return page;
}

test("a program is shown as it says it is, and its screen is not guessed at meanwhile", async () => {
  const profile = quietProfile();
  const app = await launchTron(profile);
  try {
    const page = await opened(app);
    const screen = page.locator(".xterm-screen");
    const box = page.locator(sel.boxText);
    await box.fill(String.raw`bash -c 'printf "\e]7501;?\a"; IFS= read -rs -d "\\" r; printf "answer:%q\n" "$r"'`);
    await box.press("Enter");
    await expectScreen(screen, 15_000).toContain(ANSWER);

    const row = page.locator(".session-row").first();
    const say = async (line: string) => {
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
    };
    await screen.click();
    await say(REPORTER);
    await say("state=working");
    await expect(row.locator(".spinner")).toBeVisible();
    await say("state=blocked:kind=permission");
    await expect(row.locator(".needs-you")).toBeVisible();
    await expect(row.locator(".spinner")).toHaveCount(0);

    // Read from the screen, this line would mean that someone is needed.
    await say("state=working");
    await say("This step needs approval");
    await expectScreen(screen).toContain("This step needs approval");
    await page.waitForTimeout(1500);
    await expect(row.locator(".needs-you")).toHaveCount(0);
    await expect(row.locator(".spinner")).toBeVisible();

    // The program ends with someone still needed: the prompt that comes back says it is over.
    await say("state=blocked:kind=question");
    await expect(row.locator(".needs-you")).toBeVisible();
    await page.keyboard.press("Control+c");
    await say("clear");
    await expect(row.locator(".needs-you")).toHaveCount(0);
    await expect(row.locator(".spinner")).toHaveCount(0);

    // A program that says nothing about itself is still read from the screen.
    await say("echo This step needs approval; sleep 30");
    await expect(row.locator(".needs-you")).toBeVisible();
  } finally {
    await quitTron(app);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("who looks at another session is told what a program waits for", async () => {
  const profile = quietProfile();
  const app = await launchTron(profile);
  try {
    const page = await opened(app);
    const id = await firstSession(page);
    await page.locator(".xterm-screen").click();
    await page.keyboard.type(REPORTER);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate((id) => window.electron!.ipcRenderer.invoke("terminal.foreground", id), id)).toBe("bash");
    await page.locator(sel.tabCreate).click();
    await expect(page.locator(sel.session)).toHaveCount(2);
    await page.evaluate((id) => window.electron!.ipcRenderer.send("terminal.write", { id, data: "state=blocked:kind=question\r" }), id);
    await expect(page.locator(".notices").getByText("has a question")).toBeVisible();
  } finally {
    await quitTron(app);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("reports and questions in a history that comes back are not live", async () => {
  const profile = quietProfile();
  let app = await launchTron(profile);
  try {
    let page = await opened(app);
    const box = page.locator(sel.boxText);
    await box.fill(String.raw`bash -c 'stty -echo; printf "\e]7501;?\a\e]7501;state=blocked:kind=permission\a"; echo waiting-here; sleep 600'`);
    await box.press("Enter");
    await expect(page.locator(".session-row .needs-you")).toBeVisible({ timeout: 15_000 });

    await quitTron(app);
    app = await launchTron(profile);
    page = await opened(app);
    const screen = page.locator(".xterm-screen");
    await expectScreen(screen, 15_000).toContain("waiting-here");
    await page.waitForTimeout(1500);
    await expect(page.locator(".session-row .needs-you")).toHaveCount(0);
    expect(await screenText(screen)).not.toContain("states=");
  } finally {
    await quitTron(app);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
