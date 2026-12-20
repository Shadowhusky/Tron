import { test, expect } from "../fixtures/app";

test("starters prepare editable drafts and keep the shell input untouched", async ({
  page,
}) => {
  const dock = page.getByRole("complementary", { name: "Tron Agent" });
  const composer = dock.getByLabel("Ask Tron", { exact: true });
  await expect(dock).toBeVisible();
  await dock.getByText("Generate a command").click();
  await expect(composer).toHaveValue("Suggest a shell command to ");
  await expect(dock.getByLabel("Assistant mode")).toHaveText("Ask");
  await expect(page.getByTestId("smart-input-textarea")).toHaveValue("");
  await dock.getByLabel("Assistant mode").click();
  await page.getByRole("button", { name: /Plan.*Draft steps/ }).click();
  await expect(dock.getByLabel("Assistant mode")).toHaveText("Plan");
  await composer.fill("Plan a changelog update");
  await dock.getByTitle("Close agent").click();
  await expect(dock).toBeHidden();
  await page.locator(".agent-toggle").click();
  await expect(composer).toHaveValue("Plan a changelog update");
  await expect(page.getByTestId("agent-overlay")).toBeHidden();
});

test("splitting a reopened dock leaves both shells usable", async ({
  page,
}) => {
  await expect(
    page.getByRole("separator", { name: "Resize agent" }),
  ).toBeVisible();
  const toggle = page.locator(".agent-toggle");
  await toggle.click();
  await toggle.click();
  await expect(page.locator(".agent-dock")).toBeVisible();
  await page.locator(".split-action").click();
  await expect(
    page.locator(".shell-column:not([inert]) .xterm-screen"),
  ).toHaveCount(2);
  await expect(page.locator(".agent-dock")).toHaveCount(0);
  await toggle.click();
  await expect(page.locator(".agent-dock")).toHaveCount(1);
  await page.getByTitle("Close agent").click();
  await expect(page.locator(".shell-column:not([inert])")).toHaveCount(2);
});
