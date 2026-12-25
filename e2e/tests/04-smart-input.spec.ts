import { test, expect } from "../fixtures/app";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";

test.describe("The box", () => {
  test.beforeEach(async ({ page }) => {
    await expect(page.locator(sel.boxText)).toBeVisible();
  });

  test("the key says what Enter does with the text", async ({ page }) => {
    const box = page.locator(sel.boxText);
    const key = page.locator(sel.key);
    await box.fill("git status");
    await expect(key).toHaveText("Run");
    await box.fill("why does the build take so long?");
    await expect(key).toHaveText("Ask");
  });

  test("a command copied from instructions runs without what stands around it", async ({ page }) => {
    const box = page.locator(sel.boxText);
    await box.fill("# Don't forget this one\n$ echo made\n$ echo it");
    await expect(page.locator(sel.key)).toHaveText("Run");
    await box.press("Enter");
    // An open quote would have taken the second one.
    await expectScreen(page.locator(".xterm-screen").first()).toMatch(/^made$[^]*^it$/m);
    await expectScreen(page.locator(".xterm-screen").first()).not.toMatch(/forget|not found/);
  });

  test("a choice in the menu holds until Tron decides again", async ({ page }) => {
    const key = page.locator(sel.key);
    await page.locator(sel.boxText).fill("list the biggest files");
    for (const [act, word] of [["run", "Run"], ["ask", "Answer"], ["plan", "Plan"], ["suggest", "Suggest"], ["agent", "Ask"]]) {
      await page.locator(sel.keyMenu).click();
      await page.locator(sel.keyOption(act)).click();
      await expect(key).toHaveText(word);
    }
    await page.locator(sel.keyMenu).click();
    await page.locator(sel.keyOption("auto")).click();
    await page.locator(sel.boxText).fill("ls -la");
    await expect(key).toHaveText("Run");
  });

  test("the menu closes without a choice", async ({ page }) => {
    await page.locator(sel.keyMenu).click();
    await expect(page.locator(sel.keyOption("run"))).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(sel.keyOption("run"))).toBeHidden();
  });

  test("Shift and Enter start a new line", async ({ page }) => {
    const box = page.locator(sel.boxText);
    await box.click();
    await box.pressSequentially("line one");
    await box.press("Shift+Enter");
    await box.pressSequentially("line two");
    await expect(box).toHaveValue("line one\nline two");
  });

  test("command substitution in the text is never run while typing", async ({ page }) => {
    const box = page.locator(sel.boxText);
    await box.fill("echo made");
    await box.press("Enter");
    await box.pressSequentially("ls $(touch tron_e2e_marker)", { delay: 30 });
    await page.waitForTimeout(800);
    await box.fill("ls tron_e2e_marker || echo never_made");
    await box.press("Enter");
    await expectScreen(page.locator(".xterm-screen").first()).toContain("never_made");
  });
});
