import { test, expect, type Browser, type Page } from "@playwright/test";
import { expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { Client, TestServer } from "../helpers/server";
import { openSettings } from "../helpers/settings";

/** Browsers that sign in to a server without the app, as people do. */

let server: TestServer;
test.beforeEach(async () => {
  server = await TestServer.start();
});
test.afterEach(() => server.end());
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const device = async (browser: Browser) => (await browser.newContext()).newPage();
const signedIn = (page: Page) => expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
const shell = (page: Page) => page.locator(".xterm-screen:visible").first();
const alert = (page: Page) => page.getByRole("alert");

async function run(page: Page, command: string, shows: string) {
  await expectScreen(shell(page)).toMatch(/\S/);
  await shell(page).click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await expectScreen(shell(page)).toContain(shows);
}

test("the front door asks for the code, says what is wrong, and lets the device in", async ({ browser }) => {
  const first = await server.firstCode();
  const page = await device(browser);
  await page.goto(server.url);
  await expect(page.getByRole("heading", { name: /^Sign in to / })).toBeVisible();
  await expect(page.getByText("npm run pair", { exact: true })).toBeVisible();
  const code = page.getByTestId("sign-in-code");
  await expect(code).toBeFocused();

  await page.getByTestId("sign-in").click();
  await expect(alert(page)).toHaveText("Type the code first.");
  await expect(code).toBeFocused();
  await code.pressSequentially("aaaa-aaaa");
  await expect(code).toHaveValue("AAAA AAAA");
  await expect(alert(page)).toHaveText("That is not the code.");
  await code.fill("");
  await expect(alert(page)).toBeHidden();

  // Just after a wrong code the computer asks for a moment. The page waits it out and says nothing.
  await page.evaluate(() =>
    new MutationObserver(() => {
      const line = document.querySelector(".door [role=alert]");
      if (line) sessionStorage.setItem("said", line.textContent!);
    }).observe(document.body, { subtree: true, childList: true, characterData: true }),
  );
  await code.pressSequentially(first.toLowerCase());
  await signedIn(page);
  expect(await page.evaluate(() => sessionStorage.getItem("said"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("tron_device_token"))).toBeTruthy();

  // The same code does not work twice.
  const other = await device(browser);
  await other.goto(server.url);
  await other.getByTestId("sign-in-code").pressSequentially(first);
  await expect(alert(other)).toHaveText("That code has run out. Make a new one.");
  await expect(other.getByTestId("sign-in-code")).toHaveValue("");
});

test("after several wrong codes in a row, the door says how long to wait", async ({ browser }) => {
  const page = await device(browser);
  await page.goto(server.url);
  const code = page.getByTestId("sign-in-code");
  await expect(code).toBeFocused();
  // Four wrong codes from this address, each sent once the wait before it is over: 1, 2 and 4 seconds.
  for (let wrong = 0; wrong < 4; ) {
    const guess = new Client(server.url);
    const answer = await guess.signIn({ code: "AAAAAAAA", page: "guess", visit: "guess" });
    guess.close();
    if (answer.why === "slow") await new Promise((resolve) => setTimeout(resolve, answer.wait * 1000));
    else wrong++;
  }
  await code.pressSequentially("CCCCCCCC");
  await expect(alert(page)).toHaveText(/^Too many tries\. Wait [5-8] seconds, then try again\.$/);
});

test("a code in the address signs in, and leaves the address", async ({ browser }) => {
  const page = await device(browser);
  await page.goto(await server.invite());
  await signedIn(page);
  expect(page.url()).toBe(`${server.url}/`);
});

test("loading again brings the same sessions back, and a second tab has its own", async ({ browser }) => {
  const page = await device(browser);
  await page.goto(await server.invite());
  await signedIn(page);
  await run(page, "printf 'first-%s\\n' tab", "first-tab");

  await page.reload();
  await signedIn(page);
  await expectScreen(shell(page)).toContain("first-tab");

  const second = await page.context().newPage();
  await second.goto(server.url);
  await signedIn(second);
  await expectScreen(shell(second)).toMatch(/\S/);
  expect(await screenText(shell(second))).not.toContain("first-tab");
  await run(second, "printf 'second-%s\\n' tab", "second-tab");

  // Neither took the other's sessions.
  await page.bringToFront();
  await run(page, "printf 'still-%s\\n' here", "still-here");
  expect(await screenText(shell(page))).not.toContain("second-tab");
});

test("a browser that has lost its storage is still signed in, as the same device, until it is removed", async ({ browser }) => {
  const page = await device(browser);
  await page.goto(await server.invite());
  await signedIn(page);
  await expect.poll(async () => (await page.context().cookies(`${server.url}/api/device`)).length).toBe(1);
  // An app on the home screen of an iPhone starts like this: with the cookies of Safari, and nothing else.
  const app = await device(browser);
  await app.context().addCookies(await page.context().cookies(`${server.url}/api/device`));
  // It is also known when the computer could not be reached at first.
  let isAway = true;
  await app.route("**/api/device", (route) => (isAway ? route.abort() : route.fallback()));
  await app.routeWebSocket(/\/ws/, (socket) => (isAway ? socket.close() : void socket.connectToServer()));
  await app.goto(server.url);
  await app.waitForTimeout(1_500);
  isAway = false;
  await signedIn(app);
  await openSettings(app, "remote-access");
  await expect(app.getByTestId("device")).toHaveCount(1);

  await app.getByTestId("device").getByRole("button", { name: /^Remove/ }).click();
  await app.getByTestId("remove-device").click();
  for (const one of [app, page]) {
    await expect(one.getByRole("heading", { name: /^Sign in to / })).toBeVisible({ timeout: 10_000 });
    await one.reload();
    await expect(one.getByRole("heading", { name: /^Sign in to / })).toBeVisible();
  }
});

test("a signed-in browser lets the next device in, and can remove it", async ({ browser }) => {
  const page = await device(browser);
  await page.goto(await server.invite());
  await signedIn(page);
  await openSettings(page, "remote-access");
  await expect(page.getByTestId("toggle-webServer")).toHaveCount(0);
  await expect(page.getByTestId("device")).toContainText("This device");

  await page.getByTestId("add-device-open").click();
  const dialog = page.getByTestId("add-device");
  await expect(dialog.getByRole("heading", { name: "Add a device" })).toBeVisible();
  await expect(page.getByTestId("add-device-address")).toHaveText(`http://localhost:${server.port}`);
  await expect(page.getByTestId("add-device-code")).toHaveText(/^[A-Z0-9]{4} [A-Z0-9]{4}$/);
  await expect(dialog.locator(".pair-picture svg path")).toHaveAttribute("d", /^M/);
  await expect(dialog).toContainText(/Works once, for another (9:5\d|10:00)/);
  await expect(dialog).toHaveCSS("transform", "none");
  const size = await dialog.boundingBox();

  const phone = await device(browser);
  await phone.goto(server.url);
  await phone.getByTestId("sign-in-code").pressSequentially(await page.getByTestId("add-device-code").innerText());
  await signedIn(phone);
  await run(phone, "printf 'phone-%s\\n' here", "phone-here");

  await expect(dialog.getByRole("heading", { name: /can use this computer now$/ })).toBeVisible();
  expect(await dialog.boundingBox()).toEqual(size);
  await page.getByTestId("add-device-done").click();
  await expect(page.getByTestId("device")).toHaveCount(2);

  const row = page.getByTestId("device").filter({ hasNotText: "This device" });
  await row.getByRole("button", { name: /^Remove/ }).click();
  await page.getByTestId("remove-device").click();
  await expect(phone.getByRole("heading", { name: /^Sign in to / })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("device")).toHaveCount(1);
  // Only the new id that servers before 1.13 know a browser by.
  expect(await phone.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("tron")))).toEqual(["tron_client_token"]);
});

test("over a slow connection, a section that is pressed while the settings still load is the one that opens", async ({ browser }) => {
  const page = await device(browser);
  await page.route(/SettingsPane-[\w-]+\.js/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
  await page.goto(await server.invite("?skip-setup=true"));
  await signedIn(page);
  await page.locator(sel.tabSettings).click();
  await page.locator(sel.settingsNav("agent")).click();
  await expect(page.locator(sel.settingsPane).getByRole("heading", { name: "Agent" })).toBeVisible({ timeout: 15_000 });
});
