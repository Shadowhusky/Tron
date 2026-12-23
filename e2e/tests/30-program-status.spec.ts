import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { asks, oldConsole, onWindows, removeFolder, runsAs, runsNode } from "../helpers/shell";
import { runsIn } from "../helpers/terminal";

// Programs that speak the Program Status Protocol (OSC 7501) say themselves whether they work or wait for someone.

/** The line that starts a program: one for bash, or on Windows one for Node. */
const program = (profile: string, bash: string, node: string) => (onWindows ? runsNode(profile, node) : `bash -c '${bash}'`);

/** Reports each line that starts with `state=`, and prints every other line. */
const reporter = (profile: string) =>
  program(
    profile,
    String.raw`stty -echo; echo listening; while read -r s; do case $s in state=*) printf "\e]7501;%s\a" "$s";; *) echo "$s";; esac; done`,
    String.raw`console.log("listening"); require("node:readline").createInterface({ input: process.stdin }).on("line", (s) => process.stdout.write(s.startsWith("state=") ? "\x1b]7501;" + s + "\x07" : s + "\n"));`,
  );
const ANSWER = String.raw`answer:"\u001b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\u001b\\"`;

/** A profile whose notices stay inside the hidden window. */
function quietProfile() {
  const profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal",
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
    // The console that comes with Windows lets reports through, and keeps the answer to a question.
    if (!oldConsole) {
      await box.fill(asks(profile, "\x1b]7501;?\x07", "\x1b\\"));
      await box.press("Enter");
      await expectScreen(screen, 15_000).toContain(ANSWER);
    }

    const row = page.locator(".session-row").first();
    const say = async (line: string) => {
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
    };
    await screen.click();
    await say(reporter(profile));
    await expectScreen(screen).toMatch(/^listening\s*$/m);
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
    // Windows throws away what is typed before the program has ended.
    const id = await firstSession(page);
    await expect.poll(async () => (await runsIn(page, id, "bash")) || (await runsIn(page, id, "node"))).toBe(false);
    await say("clear");
    await expect(row.locator(".needs-you")).toHaveCount(0);
    await expect(row.locator(".spinner")).toHaveCount(0);

    // A program that says nothing about itself is still read from the screen.
    await say('echo "This step needs approval"; sleep 30');
    await expect(row.locator(".needs-you")).toBeVisible();
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

test("who looks at another session is told what a program waits for", async () => {
  const profile = quietProfile();
  const app = await launchTron(profile);
  try {
    const page = await opened(app);
    const id = await firstSession(page);
    await page.locator(".xterm-screen").click();
    await page.keyboard.type(reporter(profile));
    await page.keyboard.press("Enter");
    await expect.poll(() => runsIn(page, id, "bash")).toBe(true);
    await page.locator(sel.tabCreate).click();
    await expect(page.locator(sel.session)).toHaveCount(2);
    await page.evaluate((id) => window.electron!.ipcRenderer.send("terminal.write", { id, data: "state=blocked:kind=question\r" }), id);
    await expect(page.locator(".notices").getByText("has a question")).toBeVisible();
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

test("reports and questions in a history that comes back are not live", async () => {
  const profile = quietProfile();
  let app = await launchTron(profile);
  try {
    let page = await opened(app);
    const box = page.locator(sel.boxText);
    await box.fill(program(
      profile,
      String.raw`stty -echo; printf "\e]7501;?\a\e]7501;state=blocked:kind=permission\a"; echo waiting-here; sleep 600`,
      String.raw`process.stdout.write("\x1b]7501;?\x07\x1b]7501;state=blocked:kind=permission\x07waiting-here\n"); setInterval(() => {}, 1000);`,
    ));
    await box.press("Enter");
    await expect(page.locator(".session-row .needs-you")).toBeVisible({ timeout: 15_000 });

    await quitTron(app);
    app = await launchTron(profile);
    page = await opened(app);
    const screen = page.locator(".xterm-screen");
    // Windows starts a shell on an empty screen, so what was there before is above it.
    if (onWindows) await expectScreen(screen, 15_000).toMatch(/^PS [^\n]*>\s*$/);
    const back = async () => {
      if (onWindows) {
        await screen.hover();
        await page.mouse.wheel(0, -2000);
      }
      return screenText(screen);
    };
    await expect.poll(back, { timeout: 15_000 }).toContain("waiting-here");
    await page.waitForTimeout(1500);
    await expect(page.locator(".session-row .needs-you")).toHaveCount(0);
    expect(await screenText(screen)).not.toContain("states=");
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

/** An agent that sets its title and reports as the lines it gets say, and draws its box again whenever its size changes. */
const AGENT = `
const draw = () => process.stdout.write("\\x1b[2J\\x1b[Hagent-box> ");
process.stdin.setRawMode(true).on("data", (data) => {
  for (const line of String(data).split("\\r")) {
    if (line.startsWith("state=")) process.stdout.write("\\x1b]7501;" + line + "\\x07");
    else if (line.startsWith("title=")) process.stdout.write("\\x1b]0;" + line.slice(6) + "\\x07");
    else if (line === "quit") process.exit();
    else if (line) process.stdout.write(line);
  }
});
process.stdout.on("resize", draw);
draw();`;

/** Types a line that the program in front gets as one piece. */
const tell = async (page: Page, id: string, line: string) => {
  await page.evaluate(([id, data]) => window.electron!.ipcRenderer.send("terminal.write", { id, data }), [id, `${line}\r`]);
};

test("a page that is loaded again knows what runs, what it said last, and when it is done", async () => {
  const profile = quietProfile();
  const app = await launchTron(profile);
  try {
    const page = await opened(app);
    const row = page.locator(".session-row").first();
    const box = page.locator(sel.box).first();
    await page.locator(sel.boxText).fill(runsAs(profile, "claude", AGENT));
    await page.locator(sel.boxText).press("Enter");
    await expectScreen(page.locator(".xterm-screen")).toContain("agent-box>");
    const id = await firstSession(page);
    await tell(page, id, "title=✳ Claude Code");
    await tell(page, id, "state=working:app=claude-code");
    await tell(page, id, "title=Push to main");
    await expect(row.locator(".spinner")).toBeVisible();
    await expect(row).toContainText("Push to main");
    // So much that the line which started it is gone from the history.
    await tell(page, id, `${"x".repeat(130_000)}\rthat-was-all`);
    await expectScreen(page.locator(".xterm-screen"), 30_000).toContain("that-was-all");

    const shown = await screenText(page.locator(".xterm-screen"));
    // The box is away, and stays so from the first outline on.
    await page.addInitScript(() => {
      const watch = () => Object.assign(window, { outlined: document.getElementById("tron-loader")?.querySelectorAll("i:last-of-type").length && getComputedStyle(document.querySelector("#tron-loader > i:last-of-type")!).display });
      document.addEventListener("DOMContentLoaded", watch);
    });
    await page.reload();
    expect(await page.evaluate(() => (window as { outlined?: string }).outlined)).toBe("none");
    await expectScreen(page.locator(".xterm-screen"), 15_000).toBe(shown);
    await expect(row.locator(".spinner")).toBeVisible();
    await expect(row).toContainText("Push to main");
    await expect(box).toBeHidden();
    await tell(page, id, "state=done:app=claude-code");
    await expect(row.locator(".spinner")).toHaveCount(0);
    await expect(row).toContainText("Push to main");
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

test("a session is called what its agent works on, also while that rests, and not any more when it has ended", async () => {
  const profile = quietProfile();
  const app = await launchTron(profile);
  try {
    const page = await opened(app);
    const row = page.locator(".session-row").first();
    await page.locator(sel.boxText).fill(runsAs(profile, "claude", AGENT));
    await page.locator(sel.boxText).press("Enter");
    await expectScreen(page.locator(".xterm-screen")).toContain("agent-box>");
    const id = await firstSession(page);
    for (const name of ["Fix the cart", "Name the tests"]) {
      await tell(page, id, `title=✳ ${name}`);
      await expect(row).toContainText(name);
    }
    await tell(page, id, "quit");
    await expect(row).not.toContainText("Name the tests");
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

test("an agent that ended with the last run of Tron does not work any more", async () => {
  const profile = quietProfile();
  let app = await launchTron(profile);
  try {
    let page = await opened(app);
    // Codex tells with its title whether it works.
    await page.locator(sel.boxText).fill(program(
      profile,
      String.raw`printf "\e]0;⠋ Fix the parser\a• Working (12s • esc to interrupt)\n"; sleep 600`,
      String.raw`process.stdout.write("\x1b]0;⠋ Fix the parser\x07• Working (12s • esc to interrupt)\n"); setInterval(() => {}, 1000);`,
    ));
    await page.locator(sel.boxText).press("Enter");
    await expect(page.locator(".session-row")).toContainText("Fix the parser", { timeout: 15_000 });
    await quitTron(app);
    app = await launchTron(profile);
    page = await opened(app);
    await expect.poll(() => screenText(page.locator(".xterm-screen")), { timeout: 15_000 }).toMatch(onWindows ? /^PS [^\n]*>\s*$/ : /Working \(12s/);
    await page.waitForTimeout(1500);
    await expect(page.locator(".session-row .spinner")).toHaveCount(0);
    await expect(page.locator(".session-row")).not.toContainText("Fix the parser");
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});

test("an agent whose title shows no sign any more is done, also while somebody types", async () => {
  const profile = quietProfile();
  const app = await launchTron(profile);
  try {
    const page = await opened(app);
    const row = page.locator(".session-row").first();
    await page.locator(sel.boxText).fill(runsAs(profile, "codex", AGENT));
    await page.locator(sel.boxText).press("Enter");
    await expectScreen(page.locator(".xterm-screen")).toContain("agent-box>");
    const id = await firstSession(page);
    for (const sign of ["⠋", "⠙", "⠹"]) await tell(page, id, `title=${sign} tron`);
    await tell(page, id, "• Working (12s • esc to interrupt)");
    await expect(row.locator(".spinner")).toBeVisible();
    await tell(page, id, "title=tron");
    await expect(row.locator(".spinner")).toHaveCount(0);
    for (const letter of "• Working tree is clean") {
      await tell(page, id, letter);
      await page.waitForTimeout(40);
    }
    await expect(row.locator(".spinner")).toHaveCount(0);
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});
