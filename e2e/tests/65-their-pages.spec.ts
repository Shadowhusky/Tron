import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import type { Browser, BrowserContextOptions, Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { servingFromApp, signedInBrowser, type Ipc } from "../helpers/appServer";
import { clickRow, expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { onWindows, runsNode } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";

/** What a dev server shows to its own computer only opens on a phone, through Tron. */

/** The name of the computer in the network, so that the phone is not on the same one. */
const STUDIO = "studio.test";
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM, args: [`--host-resolver-rules=MAP ${STUDIO} 127.0.0.1`] } });

const { WebSocketServer } = createRequire(import.meta.url)("ws") as typeof import("ws");
const PAGE = `<!doctype html><title>Orchard</title><h1>Orchard</h1><p id="tab"></p><p id="data"></p><p id="live"></p><script>
tab.textContent = location.search;
fetch("/api").then((r) => r.text()).then((text) => (data.textContent = text));
new WebSocket("ws://" + location.host + "/hot").onmessage = (e) => (live.textContent = e.data);
</script>`;

/** Like the one of Vite: a page, some data and a socket for changes. It answers only to those who mean its own computer. */
async function startSite() {
  const isOwn = (host = "") => host.startsWith("localhost:");
  const site = http.createServer((req, res) => {
    if (!isOwn(req.headers.host)) return void res.writeHead(403).end("Blocked request. This host is not allowed.");
    if (req.url === "/api") return void res.end("42 pears");
    res.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
  });
  const sockets = new WebSocketServer({ server: site, path: "/hot", verifyClient: ({ req, origin }: { req: http.IncomingMessage; origin: string }) => isOwn(req.headers.host) && isOwn(new URL(origin).host) });
  sockets.on("connection", (socket) => socket.send("changes as they come"));
  await new Promise<void>((ready) => site.listen(0, "localhost", ready));
  const { port } = site.address() as AddressInfo;
  return { port, url: `http://localhost:${port}/shop?tab=2`, stop: () => (sockets.clients.forEach((socket) => socket.terminate()), sockets.close(), site.closeAllConnections(), new Promise((done) => site.close(done))) };
}

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const shell = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const menu = (page: Page) => page.getByRole("menu", { name: "Link" });

async function run(page: Page, command: string, shows: string | RegExp) {
  await shell(page).click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await expectScreen(shell(page)).toMatch(shows);
}
async function openOn(browser: Browser, url: string, ipc: Ipc, session: RegExp | string, options: BrowserContextOptions) {
  const page = await signedInBrowser(browser, url.replace("127.0.0.1", STUDIO), ipc, options);
  await page.locator(".session-row[data-elsewhere]", { hasText: session }).locator(".session-open").first().click({ timeout: 15_000 });
  return page;
}
/** A finger has no pointer that shows the link first. */
async function tapRow(page: Page, text: string) {
  await expect(page.locator(sel.tabBar)).toBeHidden();
  await expectScreen(shell(page), 15_000).toContain(text);
  const rows = (await screenText(shell(page))).split("\n");
  const { x, y, height } = (await shell(page).boundingBox())!;
  await page.touchscreen.tap(x + 20, y + ((rows.findIndex((row) => row.startsWith(text)) + 0.5) * height) / rows.length);
}
async function showsAll(page: Page | ReturnType<Page["frameLocator"]>) {
  await expect(page.getByRole("heading", { name: "Orchard" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#tab")).toHaveText("?tab=2");
  await expect(page.locator("#data")).toHaveText("42 pears");
  await expect(page.locator("#live")).toHaveText("changes as they come");
}

test("a phone opens the page of a dev server, with everything that is live in it, and nobody else does", async ({ page, browser }) => {
  const site = await startSite();
  try {
    await servingFromApp(page, async (url, ipc) => {
      await run(page, `echo "${site.url}"`, /^http/m);
      const phone = await openOn(browser, url, ipc, "home", PHONE);
      await tapRow(phone, site.url);
      await expect(menu(phone).getByTestId("link-forward-hint")).toHaveText(/^Runs on .+\. Tron opens it for this device only\.$/);
      await look(phone, "page-menu");
      const opened = phone.context().waitForEvent("page");
      await menu(phone).getByRole("menuitem", { name: "Open in browser" }).tap();
      const tab = await opened;
      await showsAll(tab);
      expect(tab.url()).toMatch(new RegExp(`^http://${STUDIO}:\\d+/shop\\?tab=2$`));
      await look(tab, "page-tab");
      await tab.reload();
      await showsAll(tab);

      const stranger = await (await browser.newContext()).newPage();
      await stranger.goto(tab.url());
      await expect(stranger.getByRole("heading")).toHaveText("Open this from Tron");
      await look(stranger, "page-stranger");

      // Removed from the list of devices, the phone has nothing left of it.
      const [device] = await ipc<{ id: string }[]>("devices.list");
      expect(await ipc("devices.remove", device.id)).toBe(true);
      await tab.reload();
      await expect(tab.getByRole("heading")).toHaveText("Open this from Tron");
    });
  } finally {
    await site.stop();
  }
});

test("such a page opens inside of Tron too, and says when nothing answers any more", async ({ page, browser }) => {
  const site = await startSite();
  let running = true;
  try {
    await servingFromApp(page, async (url, ipc) => {
      await run(page, `echo "${site.url}"`, /^http/m);
      const tablet = await openOn(browser, url, ipc, "home", { viewport: { width: 1100, height: 720 } });
      await clickRow(tablet, site.url);
      await menu(tablet).getByRole("menuitem", { name: "Open beside this" }).click();
      await showsAll(tablet.frameLocator(".page iframe"));
      await expect(tablet.locator(".page").getByRole("textbox")).toHaveValue(site.url.replace("http://", ""));
      await look(tablet, "page-beside");
      await tablet.reload();
      await showsAll(tablet.frameLocator(".page iframe"));

      await site.stop();
      running = false;
      await tablet.locator(".page").getByRole("button", { name: /Load again|Reload/ }).click();
      await expect(tablet.getByTestId("browser-error")).toContainText(`Nothing answers at localhost:${site.port}`);
      await look(tablet, "page-gone");
    });
  } finally {
    if (running) await site.stop();
  }
});

/** Says where its page is the way Vite does, in colours and in pieces, and goes on. */
const SERVER = `
const http = require("node:http");
http.createServer((req, res) => res.end("<h1>Orchard</h1>")).listen(0, "localhost", function () {
  process.stdout.write("\\n  \\x1b[32m\\x1b[1mVITE\\x1b[22m v7.3.8\\x1b[39m  ready in 275 ms\\n\\n  \\x1b[32m➜\\x1b[39m  \\x1b[1mLocal\\x1b[22m:   \\x1b[36mhttp://localhost:\\x1b[1m" + this.address().port);
  setTimeout(() => console.log("\\x1b[22m/\\x1b[39m\\n  ➜  Network: use --host to expose"), 100);
});`;

test("the page of a running server stands in the head of its pane, one press away, for as long as it runs", async ({ page, browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    await run(page, runsNode(test.info().outputPath(), SERVER), "--host to expose");
    const chip = (where: Page) => where.locator(".workspace-tab[data-active]").getByTestId("running-page");
    await expect(chip(page)).toHaveText(/^localhost:\d+$/);
    await look(page, "page-chip");
    await chip(page).click();
    await expect(menu(page)).toContainText("http://localhost:");
    await look(page, "page-chip-menu");
    await menu(page).getByRole("menuitem", { name: "Open beside this" }).click();
    await expect(page.frameLocator(".page iframe").getByRole("heading")).toHaveText("Orchard");
    await page.locator(".page").getByRole("button", { name: "Close" }).click();

    // A phone that comes later finds it too.
    const phone = await openOn(browser, url, ipc, /./, PHONE);
    await expect(phone.locator(sel.tabBar)).toBeHidden();
    await expect(chip(phone)).toHaveText(/^localhost:\d+$/, { timeout: 15_000 });
    await look(phone, "page-chip-phone");
    const opened = phone.context().waitForEvent("page");
    await chip(phone).tap();
    await menu(phone).getByRole("menuitem", { name: "Open in browser" }).tap();
    await expect((await opened).getByRole("heading")).toHaveText("Orchard");

    await shell(page).click();
    await page.keyboard.press("Control+c");
    for (const where of [page, phone]) await expect(chip(where)).toHaveCount(0);
  });
});

test("a page of a server that the app is connected to opens on the phone as well", async ({ page, browser }) => {
  test.skip(onWindows, "The other computer runs on this one, and its shell needs a Unix.");
  const site = await startSite();
  const machine = await startMachine("$ ", undefined, true);
  try {
    await connectTo(page, machine.address);
    await expectScreen(shell(page), 15_000).toMatch(/ \$ $/m);
    await servingFromApp(page, async (url, ipc) => {
      await run(page, `echo "${site.url}"`, /^http/m);
      const phone = await openOn(browser, url, ipc, "tron machine", PHONE);
      await tapRow(phone, site.url);
      await expect(menu(phone).getByTestId("link-forward-hint")).toHaveText("Runs on sam@127.0.0.1. Tron opens it for this device only.");
      const opened = phone.context().waitForEvent("page");
      await menu(phone).getByRole("menuitem", { name: "Open in browser" }).tap();
      await showsAll(await opened);
      // The way there belongs to the app, which shows it.
      await expect(page.getByTestId("port-forwards-chip")).toHaveText("1");
    });
  } finally {
    await site.stop();
    await machine.stop();
  }
});
