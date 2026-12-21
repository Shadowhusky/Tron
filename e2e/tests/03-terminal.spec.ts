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
});
