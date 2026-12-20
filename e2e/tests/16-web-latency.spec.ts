import { test, expect, type WebSocketRoute } from "@playwright/test";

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
  await page.getByTestId("tab-settings").click();
  await page.getByTestId("settings-nav-remote").click();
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

test("test a draft, surface a rejected key, save and reload a compatible provider", async ({
  page,
}) => {
  const api = "http://127.0.0.1:17900";
  let requests = 0;
  await page.route("**/api/ai-proxy/**", async (route) => {
    const req = route.request();
    if (req.headers()["x-target-base"] !== api) return route.continue();
    requests++;
    if (req.url().endsWith("/v1/models"))
      return route.fulfill({ json: { data: [{ id: "workspace-model" }] } });
    if (req.headers().authorization === "Bearer example-invalid")
      return route.fulfill({
        status: 401,
        json: { error: { message: "Invalid API key" } },
      });
    return route.fulfill({
      contentType: "text/event-stream",
      body: 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto(url);
  await page.getByTestId("tab-settings").click();
  const edit = page.getByTestId("provider-select");
  await edit.selectOption("openai-compat");
  await page.getByTestId("base-url-input").fill(api + "/v1/chat/completions");
  const key = page.getByTestId("api-key-input");
  await key.fill("example-invalid");
  expect(requests).toBe(0);
  await page.getByTestId("base-url-confirm").click();
  await expect(page.getByTestId("custom-model-input")).toHaveValue(
    "workspace-model",
  );
  await page.getByTestId("test-connection-button").click();
  await expect(page.getByTestId("test-status")).toContainText("Access denied");
  await page.getByTestId("base-url-input").fill(api + "/v1");
  await expect(key).toHaveValue("");
  await page.getByTestId("test-connection-button").click();
  await expect(page.getByTestId("test-status")).toContainText("Connected");
  await page.getByTestId("save-provider").click();
  await expect(page.getByTestId("test-status")).toContainText("Saved");
  await page.reload();
  await page.getByTestId("tab-settings").click();
  await expect(edit).toHaveValue("openai-compat");
  await expect(page.getByTestId("custom-model-input")).toHaveValue(
    "workspace-model",
  );
  await expect(page.getByTestId("base-url-input")).toHaveValue(api + "/v1");
});

test("wizard controls stay anchored through steps and validation at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(url);
  await page.getByTitle("Guided setup", { exact: true }).click();
  const next = page.getByTestId("onboarding-next");
  await expect(next).toBeVisible();
  const initial = await next.boundingBox();
  for (let i = 0; i < 2; i++) {
    await next.click();
    expect(await next.boundingBox()).toEqual(initial);
  }
  await page
    .getByTestId("onboarding-provider-select")
    .selectOption("openai-compat");
  await next.click();
  await expect(page.getByTestId("onboarding-wizard")).toContainText(
    "No model validated yet",
  );
  expect(await next.boundingBox()).toEqual(initial);
  await next.click();
  expect(await next.boundingBox()).toEqual(initial);
  await expect(next).toHaveText("Get Started");
});
