import { test, expect, VERSION } from "../fixtures/app";
import { startModel } from "../helpers/model";
import { keepQuiet, mayPress, pressEverything, startAfresh, TAKES_MS, type Screens } from "../helpers/presses";
import { openProvider, openSettings } from "../helpers/settings";

const SECTIONS = ["models", "agent", "tools", "appearance", "machines", "remote-access", "shortcuts", "updates", "storage"];
const SCREENS: Screens = {
  ...Object.fromEntries(SECTIONS.map((id) => [id, (page) => openSettings(page, id)])),
  "a model on this computer": async (page) => (await openSettings(page), await openProvider(page, "ollama")),
  "a cloud": async (page) => (await openSettings(page), await openProvider(page, "anthropic")),
  "a new tool": async (page) => (await openSettings(page, "tools"), await page.getByTestId("add-tool").click()),
};

test("every press in the settings leads somewhere", async ({ page, electronApp }) => {
  test.skip(!mayPress);
  test.setTimeout(TAKES_MS);
  const model = await startModel(["some-model", "another-model"]);
  const did = await keepQuiet(electronApp);
  expect(await pressEverything(page, SCREENS, { again: () => startAfresh(page, VERSION, model.address), did })).toEqual([]);
  model.stop();
});
