import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";

/** The phone and the computer have the same sessions, wherever they were begun. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1" };
const shell = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const rows = (page: Page) => page.locator(sel.tabBar).locator(".session");
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

async function run(page: Page, command: string, shows: string | RegExp) {
  await expectScreen(shell(page), 15_000).toMatch(/\S/);
  await shell(page).click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await expectScreen(shell(page)).toMatch(shows);
}
const list = async (phone: Page) => {
  await phone.getByRole("button", { name: "Sessions", exact: true }).first().tap();
  await expect(phone.locator(sel.tabBar)).toBeInViewport({ ratio: 1 });
};
async function begin(phone: Page) {
  await list(phone);
  await phone.getByTestId("tab-create-dropdown").tap();
  await phone.getByTestId("tab-create-terminal").tap();
  await expect(phone.locator(sel.tabBar)).toBeHidden();
}
/** The list stays open. */
async function close(phone: Page, name: string) {
  await list(phone);
  const row = rows(phone).filter({ hasText: name });
  await row.locator(".session-open").click({ button: "right" });
  await phone.getByRole("menuitem", { name: "Close", exact: true }).tap();
}

test("a phone shows what is in front on the computer, and what it begins is there at once", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, "echo from-the-app-$((6*7))", "from-the-app-42");
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expectScreen(shell(phone), 15_000).toContain("from-the-app-42");
    await expect(phone.locator(sel.tabBar)).toBeHidden();
    await expect(rows(page)).toHaveCount(1);
    await look(phone, "begun-first");

    await begin(phone);
    await run(phone, "mkdir orchard; cd orchard; echo from-the-phone-$((6*7))", "from-the-phone-42");
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).last().locator(".session-note")).toHaveText("On iPhone");
    // Nobody at the computer was taken anywhere.
    await expectScreen(shell(page)).toContain("from-the-app-42");
    await look(page, "begun-app");
    await list(phone);
    await expect(rows(phone)).toHaveCount(2);
    await expect(phone.locator(".session-row[data-elsewhere]")).toHaveCount(0);
    await look(phone, "begun-list");
    await phone.keyboard.press("Escape");

    // Closed where it was begun, it is gone in both places.
    await close(phone, "orchard");
    await expect(rows(phone)).toHaveCount(1);
    await expect(rows(page)).toHaveCount(1, { timeout: 20_000 });
    await expectScreen(shell(phone)).toContain("from-the-app-42");
  });
});

test("once somebody has opened it at the computer, the phone only lets go of it", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await begin(phone);
    await run(phone, "mkdir orchard; cd orchard; echo from-the-phone-$((6*7))", "from-the-phone-42");
    await rows(page).last().locator(".session-open").click();
    await expectScreen(shell(page)).toContain("from-the-phone-42");
    await expect(rows(page).last().locator(".session-note")).toHaveText("");
    await close(phone, "orchard");
    const theirs = phone.locator(".session-row[data-elsewhere]", { hasText: "orchard" });
    await expect(theirs.locator(".session-note")).toHaveText("In the app", { timeout: 20_000 });
    await run(page, "echo still-here-$((6*7))", "still-here-42");
    await theirs.locator(".session-open").tap();
    await expectScreen(shell(phone)).toContain("still-here-42");
  });
});

test("a shell that is left on the phone leaves nothing behind in the app", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await begin(phone);
    await expect(rows(page)).toHaveCount(2);
    await expectScreen(shell(phone), 15_000).toMatch(/\S/);
    await shell(phone).click();
    await phone.keyboard.type("exit");
    await phone.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(1, { timeout: 15_000 });
    await look(phone, "begun-left");
    await phone.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(phone.getByText("This session has ended.")).toBeHidden();
    await expectScreen(shell(phone)).toMatch(/\S/);
  });
});
