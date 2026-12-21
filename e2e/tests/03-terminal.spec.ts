import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { screenText } from "../helpers/screen";
import { waitForTerminalOutput } from "../helpers/wait";

test.describe("Terminal", () => {
  test.beforeEach(async ({ page }) => {
    // Wait for the terminal and the box to be ready
    await expect(page.locator(".xterm-screen")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(sel.boxText)).toBeVisible({ timeout: 10_000 });
  });

  test("can type a command and see output in terminal", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    // Type an echo command
    await textarea.click();
    await textarea.fill("echo hello_tron_test");

    // Press Enter to execute
    await textarea.press("Enter");

    // Wait for the terminal output to contain the echoed string
    await waitForTerminalOutput(page, "hello_tron_test", 15_000);

    expect(await screenText(page.locator(".xterm-screen"))).toContain("hello_tron_test");
  });

  test("can run multiple commands sequentially", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    // Run first command
    await textarea.click();
    await textarea.fill("echo first_cmd_output");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "first_cmd_output", 15_000);

    // Run second command
    await textarea.click();
    await textarea.fill("echo second_cmd_output");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "second_cmd_output", 15_000);

    // Both outputs should be in the terminal
    const xtermContent = await screenText(page.locator(".xterm-screen"));
    expect(xtermContent).toContain("first_cmd_output");
    expect(xtermContent).toContain("second_cmd_output");
  });

  test("the box empties after command submission", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    await textarea.click();
    await textarea.fill("echo clear_test");
    await textarea.press("Enter");

    // After submitting, the textarea should be cleared
    await expect(textarea).toHaveValue("", { timeout: 5_000 });
  });

  test("terminal shows shell prompt on launch", async ({ page }) => {
    // The terminal should have rendered some content (shell prompt)
    // Wait a bit for the shell to initialize and print a prompt
    await page.waitForTimeout(3_000);

    // The terminal should not be completely empty after shell init
    expect((await screenText(page.locator(".xterm-screen"))).trim().length).toBeGreaterThan(0);
  });

  test("clear terminal command works", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    // First, put some content in the terminal
    await textarea.click();
    await textarea.fill("echo unique_marker_12345");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "unique_marker_12345", 15_000);

    // Now clear the terminal
    await textarea.click();
    await textarea.fill("clear");
    await textarea.press("Enter");

    // Wait a moment for the clear to take effect
    await page.waitForTimeout(2_000);

    // After clear, the unique marker should no longer be visible
    expect(await screenText(page.locator(".xterm-screen"))).not.toContain("unique_marker_12345");
  });

  test("a terminal on screen draws with WebGL, hands it back off screen and changes renderer without moving", async ({
    page,
  }) => {
    const fast = await page.evaluate(
      () => !!document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true }),
    );
    test.skip(!fast, "WebGL runs in software here, so terminals keep the DOM renderer");
    const first = page.locator(".shell-screen").first();
    await expect(first).toHaveAttribute("data-renderer", "webgl");
    const size = () => first.locator(".xterm-screen").evaluate((screen) => [screen.style.width, screen.style.height]);
    const before = await size();

    await first.locator(".xterm-screen canvas").evaluateAll((canvases) => {
      for (const canvas of canvases as HTMLCanvasElement[]) {
        canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      }
    });
    await expect(first).not.toHaveAttribute("data-renderer", /./, { timeout: 10_000 });
    expect(await size()).toEqual(before);
    const textarea = page.locator(sel.boxText);
    await textarea.fill("echo after_the_loss");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "after_the_loss", 15_000);

    await page.locator(sel.tabCreate).click();
    await expect(page.locator(".workspace-tab")).toHaveCount(2);
    await expect(page.locator(".workspace-tab[data-active] .shell-screen")).toHaveAttribute("data-renderer", "webgl");
    await expect(first).not.toHaveAttribute("data-renderer", /./);
  });
});
