import fs from "node:fs";
import path from "node:path";
import { test, expect, type WebSocketRoute } from "@playwright/test";
import { countOnScreen, expectScreen, screenText } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { openProvider, openSettings } from "../helpers/settings";

// A fresh, loopback-only Tron web server, which each test signs in to as a new device.
let server: TestServer;
test.beforeAll(async () => {
  server = await TestServer.start();
});
test.afterAll(() => server.end());
test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });
test("local feedback precedes remote echo, and reconnect never replays a draft", async ({
  page,
}) => {
  // The kind of keys of Debian's zsh and oh-my-zsh. Like fish and the console of Windows it wants to know who has the focus.
  fs.writeFileSync(
    path.join(server.home, ".zshrc"),
    "zle-line-init() { printf '\\e[?1h\\e=\\e[?1004h' }\nzle-line-finish() { printf '\\e[?1l\\e>\\e[?1004l' }\nzle -N zle-line-init\nzle -N zle-line-finish\nbindkey '\\e[I' redisplay\nbindkey '\\e[O' redisplay\n",
  );
  let delay = 0,
    connected = true,
    peer: WebSocketRoute | undefined;
  const writes: string[] = [];
  await page.routeWebSocket(/\/ws\?v=2/, (ws) => {
    if (!connected) {
      void ws.close();
      return;
    }
    peer = ws;
    const server = ws.connectToServer();
    ws.onMessage((data) => {
      const msg = JSON.parse(String(data));
      if (msg.channel === "terminal.write" && !["\x1b[I", "\x1b[O"].includes(msg.data.data)) writes.push(msg.data.data);
      server.send(data);
    });
    server.onMessage((data) => {
      setTimeout(() => {
        if (connected && peer === ws) ws.send(data);
      }, delay);
    });
  });
  await page.goto(await server.invite());
  const screen = page.locator(".xterm-screen").first();
  await expect(screen).toBeVisible();
  await expectScreen(screen).toMatch(/\S/);
  await screen.click();
  delay = 700;
  const start = Date.now();
  await page.keyboard.type("echo PEER_TEST", { delay: 5 });
  const predicted = screen.locator(".pending-echo");
  await expect(predicted).toHaveText("echo PEER_TEST", { timeout: 450 });
  console.log("Typing including key delays", Date.now() - start, "ms");
  // Its box has room for the 14 letters and the cursor. Each stands in its cell, where the answer will draw it.
  const [letters, box] = await predicted.evaluate((layer) => {
    const text = document.createRange();
    text.selectNodeContents(layer);
    return [text.getBoundingClientRect().width, layer.getBoundingClientRect().width];
  });
  expect(Math.abs(letters - (box * 14) / 15)).toBeLessThan(0.3);
  expect(await screenText(screen)).not.toContain("PEER_TEST");
  await expect(predicted).toBeHidden();
  await expectScreen(screen).toContain("echo PEER_TEST");
  await page.keyboard.press("Enter");
  await expect.poll(() => countOnScreen(screen, "PEER_TEST")).toBe(2);
  expect(writes.join("")).toBe("echo PEER_TEST\r");
  delay = 0;
  connected = false;
  await peer?.close();
  const lost = page.locator(sel.box).getByText("Reconnecting. Your text is kept.");
  await expect(lost).toBeVisible();
  const cmd = page.locator(sel.boxText).first();
  await cmd.fill("echo KEEP_DRAFT");
  await cmd.press("Enter");
  await expect(cmd).toHaveValue("echo KEEP_DRAFT");
  connected = true;
  await expect(lost).toBeHidden();
  await expect(cmd).toHaveValue("echo KEEP_DRAFT");
  expect(writes.join("")).not.toContain("KEEP_DRAFT");
  // Whoever clicked into the terminal has not begun a line there that would have to be given up.
  await cmd.press("Enter");
  await expect.poll(() => countOnScreen(screen, "KEEP_DRAFT")).toBe(2);
  expect(writes.join("")).toBe("echo PEER_TEST\recho KEEP_DRAFT\r");
});

test("cancel a stalled handshake, then sign in to another Tron and use its terminal", async ({
  page,
}) => {
  await page.routeWebSocket("ws://127.0.0.1:19888/ws**", () => {
    /* deliberately withhold mode */
  });
  await page.goto(await server.invite());
  const connect = page.locator(sel.connectPage);
  const address = page.locator(sel.remoteAddress);
  await page.locator(sel.connectMachine).click();
  await address.fill("http://127.0.0.1:19888");
  await address.press("Enter");
  await expect(connect.getByText(/^Waiting for/)).toBeVisible();
  await connect.getByRole("button", { name: "Cancel", exact: true }).click();
  await connect.getByRole("button", { name: "Back", exact: true }).click();
  await expect(connect).toBeHidden();
  await page.locator(sel.connectMachine).click();
  await address.fill(server.url);
  await address.press("Enter");
  await expect(connect.getByText(/asks for a code\. Run npm run pair there/)).toBeVisible();
  const code = connect.getByLabel("Code", { exact: true });
  await expect(code).toBeFocused();
  const right = (await server.pair()).code;
  await code.pressSequentially("WRONGCOD");
  await expect(connect.getByText("That is not the code.")).toBeVisible();
  await code.fill("");
  await code.pressSequentially(right.toLowerCase());
  await expect(connect).toBeHidden();
  await expect(page.locator(".workspace-tab")).toHaveCount(2);
  const shell = page.locator(".xterm-screen:visible").last();
  await expectScreen(shell).toMatch(/\S/);
  await shell.click();
  await page.keyboard.type("echo CONNECTED");
  await page.keyboard.press("Enter");
  await expect.poll(() => countOnScreen(shell, "CONNECTED")).toBe(2);
  await expect(page.locator(".workspace-tab")).toHaveCount(2);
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
  await page.goto(await server.invite());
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
  await page.goto(await server.invite());
  await expect(page.locator(sel.box).first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("tron:setup")));
  const looks = page.getByRole("heading", { name: /How it looks/ });
  const before = await looks.boundingBox();
  await page.locator(sel.onboardingNext).click();
  await expect(page.locator(sel.setupStep("model"))).toHaveAttribute("data-state", "open");
  await expect.poll(() => looks.boundingBox()).toEqual(before);
});
