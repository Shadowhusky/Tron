import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { isAgentRequest, startModel } from "../helpers/model";
import { keyOf } from "../helpers/keys";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { clickRow, expectScreen, tapRow } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { useServer } from "../helpers/settings";
import { runsAs } from "../helpers/shell";
import { typeInTerminal } from "../helpers/terminal";
import { expectTidy } from "../helpers/tidy";

/** Somebody points at places in a page and says what is wrong there. The agent gets that with all it needs to find them. */

/** The name of the computer in the network, so that a phone is not on the same one. */
const STUDIO = "studio.test";
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM, args: [`--host-resolver-rules=MAP ${STUDIO} 127.0.0.1`] } });

const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(400), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

/** What React, Vue and Svelte leave on their elements in development, as far as somebody reads it. */
const SHOP = `<!doctype html><title>Shop</title>
<style>
  body { margin: 0; background: #f6f6f7; color: #17181b; font: 16px/24px system-ui; }
  main { max-width: 560px; margin: 0 auto; padding: 40px 32px 900px; }
  .row { display: flex; justify-content: space-between; padding: 14px 0; }
  .total { display: flex; justify-content: space-between; margin: 12px 0 28px; padding: 12px; font-weight: 650; }
  .pay { padding: 12px 28px; border: 0; border-radius: 10px; background: #17181b; color: #fff; font: 600 15px/20px system-ui; }
</style>
<main>
  <h1>Your cart</h1>
  <div class="row"><span>Cap</span><b>$24.00</b></div>
  <div class="row"><span>Backpack</span><b>$88.00</b></div>
  <div class="total"><span>Total</span><b>$112.00</b></div>
  <button class="pay" onclick="window.paid = true">Pay now</button>
</main>
<script>
  function PayButton() {}
  function Cart() {}
  document.querySelector(".total").__svelte_meta = { loc: { file: "src/Total.svelte", line: 4, column: 2 } };
  document.querySelector(".row").__vueParentComponent = { type: { __name: "CartRow", __file: "/home/sam/shop/src/CartRow.vue" }, parent: { type: { name: "Cart" }, parent: null } };
  document.querySelector(".pay").__reactFiber$x1 = { type: "button", _debugSource: { fileName: "src/PayButton.tsx", lineNumber: 12 }, return: { type: PayButton, return: { type: Cart, return: null } } };
</script>`;

/** Claude Code as far as this is about: it shows what it was sent, with a picture where a path was. */
const AGENT = `
let sent = "", pasting = false;
process.stdin.setRawMode(true).on("data", (data) => {
  for (const part of String(data).split(/(\\x1b\\[20[01]~)/)) {
    if (part === "\\x1b[200~") pasting = true;
    else if (part === "\\x1b[201~") pasting = false;
    else if (!pasting && part === "\\r") console.log("sent: " + sent.replace(/\\r/g, "\\n")), (sent = "");
    else sent += /\\.(png|jpe?g)/.test(part) ? "[Image #1] " : part;
    if (/\\[Image #1\\] $/.test(sent)) process.stdout.write("[Image #1]\\r\\n");
  }
});
process.stdout.write("\\x1b[?2004h\\x1b]0;✳ Claude Code\\x07ready>\\r\\n");`;

const shell = (page: Page) => page.locator(".xterm-screen").first();
const box = (page: Page) => page.getByRole("region", { name: "Point at something" });
const field = (page: Page) => box(page).getByRole("textbox");
const chips = (page: Page) => box(page).locator(".point-chip");

let shop: http.Server;
let url = "";
test.beforeEach(async ({ page }) => {
  shop = http.createServer((_, answer) => answer.setHeader("content-type", "text/html").end(SHOP));
  await new Promise<void>((ready) => shop.listen(0, "127.0.0.1", ready));
  url = `http://127.0.0.1:${(shop.address() as AddressInfo).port}`;
  await expectScreen(shell(page), 15_000).toMatch(/\S/);
});
test.afterEach(() => {
  shop.closeAllConnections();
  shop.close();
});

const goTo = (page: Page, which: "first" | "last") => page.locator(".session-row")[which]().locator(".session-open").click();

/** Opens the page from the first session, and points at the middle of something in it. */
async function openShop(page: Page) {
  await typeInTerminal(page, `echo "${url}"`);
  await clickRow(page, url);
  await page.getByRole("menuitem", { name: "Open in Tron" }).click();
  const frame = page.frameLocator(".page-body > iframe");
  await expect(frame.locator(".pay")).toBeVisible({ timeout: 15_000 });
  const at = async (selector: string, way = { x: 0.5, y: 0.5 }) => {
    // The glass that lies over the page meanwhile.
    await expect(frame.locator("html > div[popover]")).toBeAttached();
    const { x, y, width, height } = (await frame.locator(selector).boundingBox())!;
    await page.mouse.move(x + width * way.x, y + height * way.y, { steps: 3 });
    await page.waitForTimeout(100);
    return page;
  };
  return { frame, at, click: async (selector: string, way?: { x: number; y: number }) => void (await (await at(selector, way)).mouse.down(), await page.mouse.up()) };
}

test("what somebody points at reaches the agent, with its place in the code and a picture", async ({ page }) => {
  const { frame, at, click } = await openShop(page);
  await goTo(page, "first");
  await page.locator(sel.boxText).locator("visible=true").fill(runsAs(test.info().outputPath(), "claude", AGENT));
  await page.keyboard.press("Enter");
  await expectScreen(shell(page)).toContain("ready>");
  await goTo(page, "last");
  await page.getByRole("button", { name: "Point at something" }).click();
  await expect(box(page)).toContainText("Click what you mean.");
  await expectTidy(page, "pointing, before anything was pointed at");
  await at(".pay");
  await look(page, "point-hover");
  await click(".pay");
  await expect(chips(page)).toHaveText(["1Pay now"]);
  await expect(field(page)).toBeFocused();
  await expect(box(page)).toContainText("Tell Claude Code");
  await page.keyboard.type("is not in line with the rows above");
  await click(".total", { x: 0.5, y: 0.5 });
  await expect(chips(page)).toHaveText(["1Pay now", "2Total $112.00"]);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  await expectTidy(page, "two places that somebody has pointed at");
  await page.keyboard.type("should say that tax is included");
  await look(page, "point-two");
  // Somebody who is quicker than the picture is heard as well.
  await click(".row:first-of-type");
  await click("h1");
  await expect(chips(page)).toHaveText(["1Pay now", "2Total $112.00", "3Cap $24.00", "4Your cart"]);
  await box(page).getByRole("button", { name: "Leave out Your cart" }).click();
  await box(page).getByRole("button", { name: "Leave out Cap $24.00" }).click();
  await expect(field(page)).toHaveValue("should say that tax is included");
  await field(page).focus();
  // The page has heard nothing of all this.
  expect(await frame.locator("body").evaluate(() => (window as { paid?: boolean }).paid)).toBeUndefined();

  await page.keyboard.press("Enter");
  await expect(box(page)).toContainText("Claude Code has it.", { timeout: 20_000 });
  await look(page, "point-told");
  await box(page).getByRole("button", { name: "Show" }).click();
  const screen = () => page.evaluate(() => window.__tronScreen!(document.querySelector<HTMLElement>(".workspace-tab[data-active] [data-pane-session]")!.dataset.paneSession!, 200));
  await expect.poll(screen).toContain("“Pay now”: is not in line with the rows above");
  const told = (await screen()).replace(/\n/g, " ");
  expect(told).toContain("[Image #1]");
  expect(told).toMatch(/2\. “Total \$112\.00”: should say that tax is included/);
  expect(told.replace(/\s/g, "")).toContain("Inthecode:PayButtoninCart,src/PayButton.tsx:12");
  expect(told.replace(/\s/g, "")).toContain("Selector:button.pay");
  expect(told.replace(/\s/g, "")).toContain("Inthecode:src/Total.svelte:5");
});

test("the wrong part is changed for the right one, and leaving keeps what was pointed at", async ({ page }) => {
  const { frame, click } = await openShop(page);
  const point = page.getByRole("button", { name: "Point at something" });
  await point.click();
  await click(".total > b");
  await expect(chips(page)).toHaveText(["1$112.00"]);
  // A little beside it is the row around it, and that is the one that was meant.
  await click(".total", { x: 0.5, y: 0.5 });
  await expect(chips(page)).toHaveText(["1Total $112.00"]);
  await expect(field(page)).toBeFocused();
  // With the arrows to what is around it, and back.
  await page.keyboard.press("ArrowUp");
  await expect(chips(page)).toHaveText([/^1Your cart/]);
  await page.keyboard.press("ArrowDown");
  await expect(chips(page)).toHaveText(["1Total $112.00"]);

  await page.keyboard.type("is too close to the rows");
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);
  await frame.locator(".pay").click();
  expect(await frame.locator("body").evaluate(() => (window as { paid?: boolean }).paid)).toBe(true);
  // The page has the keys now, and the head gives them back.
  await page.getByRole("textbox", { name: "Address" }).focus();
  await page.keyboard.press(keyOf("pointAt"));
  await expect(chips(page)).toHaveText(["1Total $112.00"]);
  await expect(field(page)).toHaveValue("is too close to the rows");

  // The glass over the page lets it scroll.
  await expect(frame.locator("html > div[popover]")).toBeAttached();
  const body = (await page.locator(".page-body").boundingBox())!;
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => frame.locator("body").evaluate(() => scrollY)).toBeGreaterThan(100);
  await box(page).getByRole("button", { name: "Leave out Total $112.00" }).click();
  await expect(box(page)).toContainText("Click what you mean.");
  await box(page).getByRole("button", { name: "Done" }).click();
  await expect(box(page)).toHaveCount(0);
});

test("without an agent in a terminal the model hears it, with the picture", async ({ page }) => {
  let heard = "";
  const model = await startModel(["seer"], (asked) => {
    if (isAgentRequest(asked)) heard = asked;
    return JSON.stringify({ tool: "final_answer", content: "It is in line now." });
  });
  try {
    const { click } = await openShop(page);
    await useServer(page, model.address, "seer");
    await goTo(page, "last");
    await page.keyboard.press(keyOf("commandPalette"));
    await page.keyboard.type("point at");
    await page.keyboard.press("Enter");
    await expect(box(page)).toBeVisible();
    await click(".row:first-of-type");
    await expect(field(page)).toBeFocused();
    // Nothing to say yet, and the key leads to where it is said.
    await box(page).getByRole("button", { name: "Tell seer" }).click();
    await expect(field(page)).toBeFocused();
    await page.keyboard.type("needs a picture");
    await page.keyboard.press("Enter");
    await expect(box(page)).toContainText("seer has it.", { timeout: 20_000 });
    await expect.poll(() => heard).toContain("Cap $24.00”: needs a picture");
    expect(heard).toContain("CartRow in Cart, /home/sam/shop/src/CartRow.vue");
    expect(heard).toContain("What I point at");
    expect(heard).toContain("data:image/");
  } finally {
    model.stop();
  }
});

test("on a phone a finger points at something in a page that Tron brings there", async ({ page, browser }) => {
  await typeInTerminal(page, `echo "${url}"`);
  await expectScreen(shell(page)).toMatch(/^http/m);
  await page.locator(sel.boxText).fill(runsAs(test.info().outputPath(), "claude", AGENT));
  await page.keyboard.press("Enter");
  await expectScreen(shell(page)).toContain("ready>");
  await servingFromApp(page, async (served, ipc) => {
    const phone = await signedInBrowser(browser, served.replace("127.0.0.1", STUDIO), ipc, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await tapRow(phone, url);
    await phone.getByRole("menuitem", { name: "Open in Tron" }).tap();
    const frame = phone.frameLocator(".page-body > iframe");
    await expect(frame.locator(".pay")).toBeVisible({ timeout: 15_000 });
    const tap = async (selector: string) => {
      const { x, y, width, height } = (await frame.locator(selector).boundingBox())!;
      await phone.touchscreen.tap(x + width / 2, y + height / 2);
    };
    await phone.getByRole("button", { name: "Point at something" }).tap();
    await expect(box(phone)).toContainText("Tap what you mean.");
    await expect(frame.locator("html > div[popover]")).toBeAttached();
    await tap(".pay");
    await expect(chips(phone)).toHaveText(["1Pay now"]);
    await box(phone).getByRole("button", { name: "Take in what is around Pay now" }).tap();
    await expect(chips(phone)).toHaveText([/^1Your cart/]);
    await tap(".pay");
    await expect(chips(phone)).toHaveText(["1Pay now"]);
    await field(phone).tap();
    await phone.keyboard.type("is hard to hit");
    await expectTidy(phone, "pointing on a phone");
    await look(phone, "point-phone");

    // Under the glass the page moves with the finger.
    const finger = await phone.context().newCDPSession(phone);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: y ? [{ x: 195, y }] : [] });
    await touch("touchStart", 600);
    for (let y = 580; y >= 320; y -= 20) await touch("touchMove", y);
    // It rests before it lifts. Otherwise the page glides on, and the next tap would only stop it.
    await phone.waitForTimeout(300);
    await touch("touchMove", 320);
    await touch("touchEnd");
    await expect.poll(() => frame.locator("body").evaluate(() => scrollY)).toBeGreaterThan(100);
    expect(await frame.locator("body").evaluate(() => (window as { paid?: boolean }).paid)).toBeUndefined();

    await box(phone).getByRole("button", { name: "Tell Claude Code" }).tap();
    await expect(box(phone)).toContainText("Claude Code has it.", { timeout: 20_000 });
    const told = async () => (await page.evaluate(() => window.__tronScreen!(document.querySelector<HTMLElement>(".workspace-tab[data-active] [data-pane-session]")!.dataset.paneSession!, 200))).replace(/\s/g, "");
    await expect.poll(told).toContain("“Paynow”:ishardtohit");
    expect(await told()).toContain("Inthecode:PayButtoninCart,src/PayButton.tsx:12");
  });
});
