import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { startModel } from "../helpers/model";
import { useServer } from "../helpers/settings";
import { expectTidy } from "../helpers/tidy";

test.describe("Place, model and context", () => {
  let model: Awaited<ReturnType<typeof startModel>>;
  test.beforeEach(async ({ page }) => {
    model = await startModel(["first-model", "second-model"]);
    await useServer(page, model.address, "first-model");
  });
  test.afterEach(() => model.stop());

  test("the pane says where it is", async ({ page }) => {
    await expect(page.locator(sel.cwdDisplay)).toHaveText(/\S/);
  });

  test("another model takes one press", async ({ page }) => {
    const model = page.locator(sel.modelSelector);
    await expect(model).toContainText("first-model");
    await model.click();
    await page.locator(sel.modelOption("second-model")).click();
    await expect(page.locator(sel.modelMenu)).toBeHidden();
    await expect(model).toContainText("second-model");
  });

  test("the ring shows what the model can see", async ({ page }) => {
    await page.locator(sel.contextRing).click();
    const sheet = page.locator(sel.contextSheet);
    await expect(sheet).toContainText("%");
    await expectTidy(page, "what the model can see");
    await sheet.getByRole("button", { name: "Shorten it now" }).click();
    await expect(sheet.getByRole("status")).toHaveText(/^Shortened\. It takes \d+% now\.$/);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });
});
