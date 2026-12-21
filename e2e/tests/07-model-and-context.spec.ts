import { test, expect } from "../fixtures/app";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";

test.describe("Place, model and context", () => {
  test.beforeEach(async ({ page }) => {
    const address = "http://127.0.0.1:17994";
    await page.route(address + "/v1/**", (route) => route.fulfill({ json: { data: [{ id: "first-model" }, { id: "second-model" }] } }));
    await useServer(page, address, "first-model");
  });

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
    await expect(sheet).toContainText("Shorten it now");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });
});
