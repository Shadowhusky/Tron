import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { runsAs } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** Claude Code asks in its terminal, and a phone or a tablet has its answers to press. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const shell = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

/**
 * Asks as Claude Code does. The arrows move its mark and Return takes the answer that has it. A number does the same as
 * Return, as it once did there, so nobody may rely on it. After the first answer it asks something else, and what it has
 * drawn before stays above as a copy. Windows does that whenever a program clears its screen.
 */
const ASKS = String.raw`
const say = (...rows) => process.stdout.write(rows.join("\r\n") + "\r\n");
const QUESTIONS = [
  { above: ["✻ Claude Code v2.1.354", "", "⏺ I will clean up first.", "", "────────────────────", " Bash command", "", "   rm -rf build", "   Remove the build folder", "", " Do you want to proceed?"], answers: ["Yes", "Yes, and don't ask again for\r\n      rm commands in this folder", "No"], below: " Esc to cancel · Tab to amend" },
  { above: ["Which library should we use?", ""], answers: ["date-fns\r\n      One function at a time", "dayjs\r\n      Looks like Moment"], below: " Enter to select · Esc to cancel" },
];
let [asked, mark, chose] = [0, 0, ""];
function draw() {
  const now = QUESTIONS[asked];
  if (!chose) process.stdout.write("\x1b[2J\x1b[H");
  if (chose) say(chose, "");
  if (now) say(...now.above, ...now.answers.map((text, i) => (i === mark ? " ❯ " : "   ") + (i + 1) + ". " + text), "", now.below);
  else say("Thank you.");
}
process.stdout.write("\x1b]0;✳ Clean up\x07");
process.stdout.on("resize", draw);
draw();
process.stdin.setRawMode(true).on("data", (keys) => {
  for (const [key] of String(keys).matchAll(/\x1b\[[AB]|[^]/g)) {
    const now = QUESTIONS[asked];
    if (key === "\x03") process.exit();
    if (!now) continue;
    if (key === "\x1b[B") mark = Math.min(mark + 1, now.answers.length - 1);
    if (key === "\x1b[A") mark = Math.max(mark - 1, 0);
    if (/[\r\d]/.test(key)) [chose, asked, mark] = [(chose ? chose + ", " : "chose ") + (mark + 1), asked + 1, 0];
    // It draws a moment later, as over a slow connection.
    setTimeout(draw, 120);
  }
});`;

test("a question of Claude Code can be answered with one press on a phone", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await expectScreen(shell(page), 15_000).toMatch(/\S/);
    await shell(page).click();
    await page.keyboard.type(runsAs(test.info().outputPath(), "claude", ASKS));
    await page.keyboard.press("Enter");
    await expectScreen(shell(page)).toContain("Do you want to proceed?");

    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    const choices = phone.getByTestId("agent-choices");
    await expect(choices).toContainText("Do you want to proceed?", { timeout: 15_000 });
    await expect(choices.getByRole("button")).toHaveText(["1Yes", "2Yes, and don't ask again forrm commands in this folder", "3No"]);
    await expectTidy(phone, "a question of the agent in the terminal");
    await look(phone, "asks-one");
    // Folded there is little room, and open they stand side by side.
    for (const [name, width, height] of [["folded", 382, 580], ["open", 1010, 700]] as const) {
      const duo = await signedInBrowser(browser, url, ipc, { viewport: { width, height }, isMobile: true, hasTouch: true });
      await expect(duo.getByTestId("agent-choices").getByRole("button").last()).toHaveAttribute("data-counts", { timeout: 15_000 });
      await expectTidy(duo, `the same on a phone that is ${name}`);
      await look(duo, `asks-${name}`);
      await duo.context().close();
    }
    // The computer has the keys for it, and nothing in the way.
    await expect(page.getByTestId("agent-choices")).toHaveCount(0);

    // Whoever writes something else is not disturbed.
    const text = phone.locator(sel.boxText).locator("visible=true");
    await text.fill("Wait, what is in it?");
    await expect(choices).toHaveCount(0);
    await text.fill("");
    await expect(choices).toBeVisible();

    // Whoever works in another session hears what the next question is, although it follows at once.
    await page.getByTestId("tab-create").click();
    const second = choices.getByRole("button", { name: /don't ask again/ });
    await expect(second).toHaveAttribute("data-counts");
    await second.tap();
    await expectScreen(shell(phone)).toContain("chose 2");
    await expect(choices.locator("h3")).toHaveText("Which library should we use?");
    await expect(page.locator(".notice", { hasText: "Clean up" })).toContainText("Which library should we use?");
    await look(page, "asks-notice");
    await look(phone, "asks-two");
    await expect(choices.getByRole("button").last()).toHaveAttribute("data-counts");
    await choices.getByRole("button").last().tap();
    await expectScreen(shell(phone)).toMatch(/chose 2, 2\s+Thank you/);
    await expect(choices).toHaveCount(0);
  });
});
