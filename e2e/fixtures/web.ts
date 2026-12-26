import { test as base, type Page } from "@playwright/test";
import { TestServer } from "../helpers/server";
import { slowDown } from "../helpers/slow";

// Not the port of the app that runs on this computer.
const WEB_PORT = Number(process.env.TRON_TEST_PORT) || 3889;

/** One server for the specs of a worker. Each test is a new device that signs in with a code of its own. */
export const test = base.extend<{ page: Page }, { server: TestServer }>({
  server: [
    async ({}, use) => {
      const server = await TestServer.start({}, WEB_PORT);
      await use(server);
      await server.end();
    },
    { scope: "worker" },
  ],
  page: async ({ browser, server }, use) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") console.log(`[Web ${msg.type()}]: ${msg.text()}`);
    });
    page.on("pageerror", (err) => console.log(`[Web Page Error]: ${err.message}`));

    // The settings of a browser are on the server, so setup is skipped in the address.
    await page.goto(await server.invite("?skip-setup=true"));
    await page.waitForSelector('[data-testid="tab-bar"]', { timeout: 15_000 });

    await slowDown(page);
    await use(page);
    await context.close();
  },
});

export { expect } from "@playwright/test";
