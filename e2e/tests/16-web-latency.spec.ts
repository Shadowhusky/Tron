import { test, expect, type WebSocketRoute } from "@playwright/test";
import { sel } from "../helpers/selectors";
import { openProvider, openSettings } from "../helpers/settings";

// Use a fresh, loopback-only Tron web server with a zsh prompt.
const url = process.env.TRON_TEST_URL || "";
test.skip(
  !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url),
  "Requires an isolated loopback Tron server",
);
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });
test("local feedback precedes remote echo, and reconnect never replays a draft", async ({
  page,
}) => {
  let delay = 0,
    connected = true,
    peer: WebSocketRoute | undefined;
  const writes: string[] = [];
  await page.routeWebSocket(/\/ws\?token=/, (ws) => {
    if (!connected) {
      void ws.close();
      return;
    }
    peer = ws;
    const server = ws.connectToServer();
    ws.onMessage((data) => {
      const msg = JSON.parse(String(data));
      if (msg.channel === "terminal.write") writes.push(msg.data.data);
      server.send(data);
    });
    server.onMessage((data) => {
      setTimeout(() => {
        if (connected && peer === ws) ws.send(data);
      }, delay);
    });
  });
  await page.goto(url);
  const screen = page.locator(".xterm-screen").first();
  await expect(screen).toBeVisible();
  await expect(screen.locator(".xterm-rows")).not.toHaveText(/^\s*$/);
  await screen.click();
  delay = 700;
  const start = Date.now();
  await page.keyboard.type("echo PEER_TEST", { delay: 5 });
  const predicted = screen.locator(".pending-echo");
  await expect(predicted).toHaveText("echo PEER_TEST", { timeout: 450 });
  console.log("Typing including key delays", Date.now() - start, "ms");
  await expect(screen.locator(".xterm-rows")).not.toContainText("PEER_TEST");
  await expect(predicted).toBeHidden();
  await expect(screen.locator(".xterm-rows")).toContainText("echo PEER_TEST");
  await page.keyboard.press("Enter");
  await expect
    .poll(
      async () => ((await screen.innerText()).match(/PEER_TEST/g) ?? []).length,
    )
    .toBe(2);
  expect(writes.join("")).toBe("echo PEER_TEST\r");
  delay = 0;
  connected = false;
  await peer?.close();
  await expect(page.locator(".offline-label")).toBeVisible();
  const cmd = page.getByTestId("smart-input-textarea").first();
  await cmd.fill("echo KEEP_DRAFT");
  await cmd.press("Enter");
  await expect(cmd).toHaveValue("echo KEEP_DRAFT");
  connected = true;
  await expect(page.locator(".offline-label")).toBeHidden();
  await expect(cmd).toHaveValue("echo KEEP_DRAFT");
  expect(writes.join("")).not.toContain("KEEP_DRAFT");
});

test("cancel a stalled handshake, then connect to a real terminal", async ({
  page,
}) => {
  await page.routeWebSocket("ws://127.0.0.1:19888/ws**", () => {
    /* deliberately withhold mode */
  });
  await page.goto(url);
  await openSettings(page, "machines");
  const open = page.getByTitle("New Remote Connection");
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Remote server" });
  const connect = dialog.getByRole("button", { name: "Connect", exact: true });
  await page.getByTestId("remote-address").fill("127.0.0.1:19888");
  await connect.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for the server",
  );
  await page.getByLabel("Close connection dialog").click();
  await expect(dialog).toBeHidden();
  await open.click();
  await page.getByTestId("remote-address").fill(url);
  await connect.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".workspace-tab")).toHaveCount(3);
  const shell = page.locator(".xterm-screen:visible").last();
  await expect(shell.locator(".xterm-rows")).not.toHaveText(/^\s*$/);
  await shell.click();
  await page.keyboard.type("echo CONNECTED");
  await page.keyboard.press("Enter");
  await expect
    .poll(
      async () => ((await shell.innerText()).match(/CONNECTED/g) ?? []).length,
    )
    .toBe(2);
  await expect(page.locator(".workspace-tab")).toHaveCount(3);
});

test("a refused key is not saved, an accepted server is and answers", async ({
  page,
}) => {
  const api = "http://127.0.0.1:17900";
  let requests = 0;
  await page.route("**/api/ai-proxy/**", async (route) => {
    const req = route.request();
    if (req.headers()["x-target-base"] !== api) return route.continue();
    requests++;
    if (req.headers().authorization === "Bearer example-invalid")
      return route.fulfill({
        status: 401,
        json: { error: { message: "Invalid API key" } },
      });
    if (req.url().endsWith("/v1/models"))
      return route.fulfill({ json: { data: [{ id: "workspace-model" }] } });
    return route.fulfill({
      contentType: "text/event-stream",
      body: 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto(url);
  await openSettings(page);
  const row = await openProvider(page, "openai-compat");
  const address = row.locator(sel.baseUrlInput);
  const key = row.locator(sel.apiKeyInput);
  await address.fill(api + "/v1/chat/completions");
  await key.fill("example-invalid");
  expect(requests).toBe(0);
  await row.locator(sel.baseUrlConfirm).click();
  await expect(row).toContainText("That key was refused");
  await key.fill("");
  await row.locator(sel.baseUrlConfirm).click();
  await expect(row.locator(sel.modelSelect)).toContainText("workspace-model");
  await row.locator(sel.testConnectionButton).click();
  await expect(row.locator(sel.testStatus)).toContainText("Replied in");
  await row.locator(sel.useProvider("openai-compat")).click();
  await expect(row).toContainText("In use");

  await page.reload();
  await openSettings(page);
  await expect(row).toContainText("In use");
  await expect(row.locator(sel.modelSelect)).toContainText("workspace-model");
});

test("setup keeps its steps in place at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(url);
  await expect(page.locator(sel.smartInput).first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("tron:setup")));
  const looks = page.getByRole("heading", { name: /How it looks/ });
  const before = await looks.boundingBox();
  await page.locator(sel.onboardingNext).click();
  await expect(page.locator(sel.setupStep("model"))).toHaveAttribute("data-state", "open");
  await expect.poll(() => looks.boundingBox()).toEqual(before);
});
