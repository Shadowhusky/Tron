import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { clickRow } from "../helpers/screen";
import { onWindows } from "../helpers/shell";
import { connectTo, startMachine } from "../helpers/ssh";
import { expectTidy } from "../helpers/tidy";

// What runs on another machine opens here through a forwarded port, without anybody knowing what that is.

test.skip(onWindows, "The other computer needs a Unix shell, and it is this one");

/** A server that only the other machine can reach, as far as Tron knows. */
async function startSite(text: string) {
  const site = http.createServer((_ask, answer) => answer.writeHead(200, { "content-type": "text/html" }).end(`<h1>${text}</h1>`));
  await new Promise<void>((ready) => site.listen(0, "127.0.0.1", ready));
  return { port: (site.address() as AddressInfo).port, stop: () => void site.close() };
}

const menuOf = async (page: Page) => {
  await page.locator(".xterm-screen").locator("visible=true").click({ button: "right" });
  return page.getByRole("menu", { name: "Terminal" });
};
const get = (port: number) =>
  new Promise<string>((resolve) => {
    http.get({ host: "127.0.0.1", port, agent: false, timeout: 3000 }, (answer) => {
      let text = "";
      answer.on("data", (part) => (text += part)).on("end", () => resolve(text));
    }).on("error", (error) => resolve(String((error as NodeJS.ErrnoException).code)));
  });

test("a localhost address of another machine opens in a pane beside the terminal", async ({ page }) => {
  const site = await startSite("The shop is open");
  const machine = await startMachine(`http://localhost:${site.port}/\n$ `);
  await connectTo(page, machine.address);

  await clickRow(page, `http://localhost:${site.port}/`);
  const menu = page.getByRole("menu", { name: "Link" });
  await expect(menu.getByTestId("link-forward-hint")).toHaveText(`Opens through a forward of port ${site.port}.`);
  await menu.getByRole("menuitem", { name: "Open beside this" }).click();
  await expect(page.frameLocator(".page iframe").getByRole("heading")).toHaveText("The shop is open");

  // The number of forwards stands in the head, and leads to the list. The port here is another one, because this one is taken.
  const chip = page.getByTestId("port-forwards-chip");
  await expect(chip).toHaveText("1");
  await chip.click();
  const list = page.getByTestId("port-forwards-popover");
  await expect(list.getByRole("listitem")).toContainText(`leads to localhost:${site.port} on`);
  const here = Number(/127\.0\.0\.1:(\d+)/.exec(await list.getByRole("listitem").innerText())![1]);
  expect(here).not.toBe(site.port);
  expect(await get(here)).toContain("The shop is open");

  await list.getByRole("button", { name: /^Stop forwarding/ }).click();
  await expect(list.getByRole("listitem")).toHaveCount(0);
  expect(await get(here)).toBe("ECONNREFUSED");
  site.stop();
  await machine.stop();
});

test("a port is forwarded from the menu, and what cannot work says why", async ({ page }) => {
  const site = await startSite("Numbers of today");
  const machine = await startMachine("$ ");
  await connectTo(page, machine.address);
  await (await menuOf(page)).getByRole("menuitem", { name: "Forward a port" }).click();
  const form = page.getByTestId("port-forward-form");
  const there = form.getByRole("textbox").first();
  await expect(there).toBeFocused();
  await form.getByRole("button", { name: "Forward" }).click();
  await expect(there).toHaveAttribute("aria-invalid", "true");
  await expect(there).toBeFocused();
  await page.keyboard.type("the web server");
  await page.keyboard.press("Enter");
  await expect(form.getByRole("status")).toHaveText("Type a port, like 5173, or a host and port, like db:5432.");
  await there.fill(String(site.port));
  await expect(form.getByRole("status")).toBeEmpty();
  await expectTidy(page, "a port that is forwarded");
  await there.focus();
  await page.keyboard.press("Enter");
  const rows = page.getByTestId("port-forwards-popover").getByRole("listitem");
  await expect(rows).toHaveCount(1);
  await expect(there).toBeEmpty();
  const here = Number(/127\.0\.0\.1:(\d+)/.exec(await rows.innerText())![1]);
  expect(await get(here)).toContain("Numbers of today");

  // The machine is gone, and so is the port here.
  await page.keyboard.press("Escape");
  await machine.leave();
  await expect(page.getByRole("button", { name: "Reconnect", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => get(here)).toBe("ECONNREFUSED");
  site.stop();
  await machine.stop();
});
