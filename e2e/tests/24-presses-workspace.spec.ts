import type { Page } from "@playwright/test";
import { test, expect, VERSION } from "../fixtures/app";
import { startModel } from "../helpers/model";
import { keepQuiet, mayPress, pressEverything, startAfresh, TAKES_MS, type Screens } from "../helpers/presses";
import { sel } from "../helpers/selectors";

const say = (page: Page, event: string) => page.evaluate((name) => void window.dispatchEvent(new Event(name)), event);
const rowMenu = (page: Page) => page.locator(`${sel.tabBar} .session-row`).first().click({ button: "right" });

const SCREENS: Screens = {
  "the workspace": async () => {},
  "a machine to connect": (page) => page.locator(sel.connectMachine).click(),
  "its options": async (page) => (await page.locator(sel.connectMachine).click(), await page.getByRole("button", { name: /^Options for/ }).first().click()),
  "what is new": (page) => page.locator(sel.tabCreateDropdown).click(),
  "saved sessions": async (page) => {
    await rowMenu(page);
    await page.locator(sel.tabSaveRemote).click();
    await page.locator(sel.tabCreateDropdown).click();
    await page.locator(sel.tabLoadSaved).click();
  },
  "the menu of a session": rowMenu,
  "the menu of a pane": (page) => page.locator(".xterm-screen").first().click({ button: "right" }),
  "the menu of the key": (page) => page.locator(sel.keyMenu).click(),
  "what goes along": (page) => page.getByTestId("box-add").click(),
  "the models": (page) => page.locator(sel.modelSelector).click(),
  "what the model knows": (page) => page.locator(sel.contextRing).click(),
  "every session": (page) => page.getByRole("button", { name: /overview|every session/i }).first().click(),
  "the search": (page) => say(page, "tron:openCommandPalette"),
  "the first steps": (page) => say(page, "tron:setup"),
  "a folder": (page) => page.locator(sel.cwdDisplay).first().click(),
};

test("every press in the workspace leads somewhere", async ({ page, electronApp }) => {
  test.skip(!mayPress);
  test.setTimeout(TAKES_MS);
  const model = await startModel(["some-model", "another-model"]);
  const did = await keepQuiet(electronApp);
  expect(await pressEverything(page, SCREENS, { again: () => startAfresh(page, VERSION, model.address), did })).toEqual([]);
  model.stop();
});
