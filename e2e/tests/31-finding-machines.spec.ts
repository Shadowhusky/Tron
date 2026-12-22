import type { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { expectEvenGaps } from "../helpers/gaps";
import { sel } from "../helpers/selectors";
import { onWindows } from "../helpers/shell";
import { tailscaleIn } from "../helpers/tailscale";

// The app under test starts like one from the Dock, where Tailscale refuses whoever does not ask in the right way.

const tailscaleOf = async (app: ElectronApplication) => tailscaleIn(await app.evaluate(({ app }) => app.getPath("userData")));

async function connectPage(page: Page) {
  await page.locator(sel.connectMachine).click();
  return page.locator(sel.connectPage);
}

test("every machine on the Tailscale network is listed, by the name it has there", async ({ page, electronApp }) => {
  test.skip(onWindows, "The stand-in for Tailscale is a script.");
  (await tailscaleOf(electronApp)).has(
    { name: "attic-pi", ip: "100.84.12.31", expired: true },
    { name: "iphone-duo", ip: "100.84.12.10", hostname: "localhost" },
    { name: "studio-mini", ip: "127.0.0.1", online: true, hostname: "Somebody's Mac mini" },
  );
  const connect = await connectPage(page);
  const network = connect.getByRole("region", { name: "On your Tailscale network" });
  await expect(network.locator(".connect-pick > b")).toHaveText(["studio-mini", "iphone-duo", "attic-pi"]);
  await expect(network.locator(".connect-pick > small")).toHaveText(["127.0.0.1", "100.84.12.10", "100.84.12.31"]);
  await expect(network.locator(".connect-slot > span")).toHaveText([/^(\d+ ms|Offline)$/, "Offline", "Signed out"], { timeout: 15_000 });
  await expectEvenGaps(page, "machines on the network");
});

test("Tron says what is wrong with Tailscale, and the machines appear once it runs", async ({ page, electronApp }) => {
  test.skip(onWindows, "The stand-in for Tailscale is a script.");
  const tailscale = await tailscaleOf(electronApp);
  tailscale.says({ BackendState: "NeedsLogin" });
  const connect = await connectPage(page);
  const card = connect.locator(".connect-trouble");
  await expect(card).toContainText("Tailscale is signed out");
  await expect(connect).toContainText("Other ways to connect");
  await expectEvenGaps(page, "Tailscale signed out");

  // Opened again, the page says so at once.
  await connect.getByRole("button", { name: "Back" }).click();
  await expect(connect).toBeHidden();
  await page.evaluate(() => {
    new MutationObserver(() => {
      const page = document.querySelector('[data-testid="connect-page"]');
      if (page) (window as { saw?: string[] }).saw = [...((window as { saw?: string[] }).saw ?? []), page.textContent ?? ""];
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await connectPage(page);
  await expect(card).toContainText("Tailscale is signed out");
  expect((await page.evaluate(() => (window as { saw?: string[] }).saw!)).filter((text) => text.includes("No other machine"))).toEqual([]);

  tailscale.says({ BackendState: "Stopped" });
  await card.getByRole("button", { name: "Look again" }).click();
  await expect(card).toContainText("Tailscale is not running");

  // Whoever has started it comes back to this window.
  tailscale.has({ name: "tower", ip: "100.84.12.8" });
  await page.evaluate(() => void window.dispatchEvent(new Event("focus")));
  await expect(connect.locator(".connect-pick > b")).toHaveText(["tower"]);
  await expect(card).toHaveCount(0);
  await expect(connect).not.toContainText("ways to connect");
});

test("a page without machines shows the ways to get some", async ({ page }) => {
  const connect = await connectPage(page);
  await expect(connect.locator(".connect-ways b")).toHaveText(["SSH", "Tailscale", "Tron on another computer"]);
  await expect(connect.locator(".connect-ways")).toContainText("Put it on your machines, and they appear here by themselves.");
  await expect(connect.getByRole("button", { name: "Get Tailscale" })).toBeVisible();
  await expectEvenGaps(page, "no machines");
  await page.locator(sel.remoteAddress).fill("root@203.0.113.7");
  await expect(connect.locator(".connect-ways")).toHaveCount(0);
  await expect(connect.locator(".connect-pick > b")).toHaveText(["root@203.0.113.7"]);
});
