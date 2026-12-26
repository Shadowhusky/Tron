import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { answers } from "../helpers/answers";
import { makeProject } from "../helpers/project";
import { sel } from "../helpers/selectors";
import { expectTidy } from "../helpers/tidy";

/** A list that could not be read does not look like an empty one, and one that takes long says so. */

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const openFromPlus = async (page: Page, name: string) => {
  await page.locator(sel.tabCreateDropdown).click();
  await page.getByRole("menuitem", { name }).click();
};

test.beforeEach(async ({ page }) => {
  await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 10_000 });
});

test("saved sessions that cannot be read have another try, and what goes wrong can be seen", async ({ electronApp, page }) => {
  await page.locator(`${sel.tabBar} .session-row`).first().click({ button: "right" });
  await page.locator(sel.tabSaveRemote).click();
  await expect(page.locator(".toast")).toContainText("Saved.");
  // The names of machines are not worth waiting for.
  await answers(electronApp, "ssh.profiles.read", "never come");
  await answers(electronApp, "savedTabs.read", "fail");
  await openFromPlus(page, "Saved sessions");
  const dialog = page.locator(sel.savedTabsModal);
  await expect(dialog).toContainText("Your saved sessions could not be read");
  await expectTidy(page, "saved sessions that cannot be read");
  await look(page, "saved-unread");
  await answers(electronApp, "savedTabs.read", "work");
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.locator(".saved-row")).toHaveCount(1);

  await answers(electronApp, "savedTabs.write", "fail");
  await dialog.getByRole("button", { name: /^Remove / }).click();
  await expect(dialog.getByRole("status").last()).toHaveText("The disk does not answer.");
  await expectTidy(page, "saved sessions that cannot be changed");
  await look(page, "saved-problem");
});

for (const { name, channel, head, busy, testId } of [
  { name: "Past conversations", channel: "terminal.conversations", head: "The past conversations could not be read", busy: "Looking for past conversations", testId: "conversations" },
  { name: "Start an agent", channel: "terminal.projects", head: "Your projects could not be read", busy: "Looking for your projects", testId: "projects" },
])
  test(`${name.toLowerCase()}: what cannot be read is no empty list`, async ({ electronApp, page }) => {
    const palette = page.getByTestId(testId);
    await answers(electronApp, channel, "never come");
    await openFromPlus(page, name);
    await expect(palette).toContainText(busy);
    await expectTidy(page, `${name} that take long`);
    await page.keyboard.press("Escape");

    await answers(electronApp, channel, "fail");
    await openFromPlus(page, name);
    await expect(palette).toContainText(head);
    await expectTidy(page, `${name} that cannot be read`);
    await look(page, `unread-${testId}`);
    // It says that it tries, and the palette stays.
    await page.keyboard.press("Enter");
    await expect(palette.getByRole("option", { name: "Trying again" })).toBeVisible();
    await expect(palette.getByRole("option", { name: "Try again" })).toBeVisible();
    await answers(electronApp, channel, "work");
    await page.keyboard.press("Enter");
    await expect(palette).not.toContainText(head);
    await expect(palette).toBeVisible();
  });

test("a file that cannot be read says why, and has another try", async ({ electronApp, page }) => {
  const project = makeProject();
  await answers(electronApp, "file.readFile", "fail");
  await page.evaluate((filePath) => void window.dispatchEvent(new CustomEvent("tron:openEditorTab", { detail: { filePath } })), project.at("src/cart.ts"));
  await expect(page.getByText("cart.ts could not be opened")).toBeVisible();
  await expect(page.getByText("The disk does not answer.")).toBeVisible();
  await expectTidy(page, "a file that cannot be read");
  await answers(electronApp, "file.readFile", "work");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".cm-content")).toContainText("export function total");
  await project.clean();
});
