import { test, expect, type WebSocketRoute } from "@playwright/test";
import { generateKeyPairSync } from "node:crypto";
import ssh2 from "ssh2";
import { countOnScreen, expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import type { AddressInfo } from "node:net";

let tron: TestServer;
let url = "";
test.beforeAll(async () => {
  tron = await TestServer.start();
  url = tron.url;
});
test.afterAll(() => tron.end());

test("replay only the output missed by a dropped browser socket", async ({
  page,
  request,
}) => {
  const entry = await request.get(url + "/index.html");
  expect(entry.headers()["cache-control"]).toContain("no-cache");
  expect((await request.get(url + "/assets/stale-test.js")).status()).toBe(404);
  const chunk = (await entry.text()).match(
    /src="\.?(\/assets\/[^"]+\.js)"/,
  )?.[1];
  expect(chunk).toBeTruthy();
  expect((await request.get(url + chunk)).headers()["cache-control"]).toContain(
    "immutable",
  );
  let peer: WebSocketRoute | undefined;
  let resume = false;
  await page.routeWebSocket(/\/ws\?v=2/, (ws) => {
    peer = ws;
    if (ws.url().includes("resume=")) resume = true;
    ws.connectToServer();
  });
  await page.goto(await tron.invite());
  const screen = page.locator(".xterm-screen").first();
  await expectScreen(screen).toMatch(/\S/);
  await page.getByLabel("Web connection details").first().click();
  await expect(page.getByText("Round trip")).toBeVisible();
  await page.keyboard.press("Escape");
  await screen.click();
  await page.keyboard.type(
    "printf 'before-%d\\n' 417; sleep 0.25; printf 'after-%d\\n' 513",
  );
  await page.keyboard.press("Enter");
  await expectScreen(screen).toContain("before-417");
  await peer!.close();
  await expectScreen(screen).toContain("after-513");
  // On a busy computer the second line can arrive before the socket is dropped.
  await expect.poll(() => resume).toBe(true);
  for (const marker of ["before-417", "after-513"])
    expect(await countOnScreen(screen, marker)).toBe(1);
});
test("a page that wakes up asks its server at once, and gets what it missed on a new socket", async ({ page }) => {
  const quiet = new Set<WebSocketRoute>();
  let current: WebSocketRoute | undefined;
  let slow = false;
  await page.routeWebSocket(/\/ws\?v=2/, async (ws) => {
    // After the network was gone, a new connection takes a moment.
    if (slow) await new Promise((resolve) => setTimeout(resolve, 1500));
    current = ws;
    const server = ws.connectToServer();
    ws.onMessage((message) => quiet.has(ws) || server.send(message));
    server.onMessage((message) => quiet.has(ws) || ws.send(message));
  });
  await page.goto(await tron.invite());
  const screen = page.locator(".xterm-screen").first();
  await expectScreen(screen).toMatch(/\S/);
  await screen.click();
  await page.keyboard.type("sleep 1; echo WOKE_$((6*7))");
  await page.keyboard.press("Enter");
  await expectScreen(screen).toContain("echo WOKE_");
  // The socket stays open and nothing passes any more, like after a night asleep.
  quiet.add(current!);
  slow = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  const lost = page.getByText("Reconnecting. Your text is kept.");
  await expect(lost).toBeVisible({ timeout: 6000 });
  await expect(lost).toBeHidden({ timeout: 10_000 });
  await expectScreen(screen).toContain("WOKE_42");
  expect((await screen.innerText()).split("WOKE_42").length).toBe(2);
});
test("a session gets what it missed, also when another one printed more than its server keeps for a page", async ({ page }) => {
  const sockets: WebSocketRoute[] = [];
  let away = false;
  await page.routeWebSocket(/\/ws\?v=2/, (ws) => {
    sockets.push(ws);
    if (away) return void ws.close();
    ws.connectToServer();
  });
  await page.goto(await tron.invite());
  const screenOf = (id: string) => page.locator(`[data-pane-session="${id}"] .xterm-screen`);
  await expectScreen(page.locator(".xterm-screen").first()).toMatch(/\S/);
  const first = (await page.locator("[data-pane-session]").first().getAttribute("data-pane-session"))!;
  const send = (id: string, data: string) => page.evaluate(([id, data]) => window.electron!.ipcRenderer.send("terminal.write", { id, data }), [id, data]);
  // An agent that works, and is done while nobody is there to hear it.
  await send(first, "printf '\\033]7501;state=working\\007'; sleep 4; printf 'missed-%d\\n' 417; printf '\\033]7501;state=done\\007'; sleep 600\r");
  await expect(page.locator(".session-row").first().locator(".spinner")).toBeVisible();
  await page.locator(sel.tabCreate).click();
  await expect(page.locator(sel.session)).toHaveCount(2);
  const second = await page.evaluate((first) => [...document.querySelectorAll<HTMLElement>("[data-pane-session]")].map((pane) => pane.dataset.paneSession!).find((id) => id !== first)!, first);
  await expectScreen(screenOf(second)).toMatch(/\S/);
  await send(second, "sleep 6; head -c 2000000 /dev/zero | tr '\\0' 'x' | fold -w 79; echo flood-over\r");
  away = true;
  for (const socket of sockets) await socket.close();
  await page.waitForTimeout(9000);
  away = false;
  await expectScreen(screenOf(second), 20_000).toContain("flood-over");
  await expect(page.locator(".session-row").first().locator(".spinner")).toHaveCount(0);
  await page.locator(".session-open").first().click();
  await expectScreen(screenOf(first)).toContain("missed-417");
  expect(await countOnScreen(screenOf(first), "missed-417")).toBe(1);
  expect(await countOnScreen(screenOf(first), "is missing here")).toBe(0);
});
test("verify host identity before authenticating and resume a live SSH shell", async ({
  page,
}) => {
  const key = () =>
    generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
      format: "pem",
      type: "pkcs1",
    });
  let shells = 0,
    auth = 0;
  const makeHost = () =>
    new ssh2.Server({ hostKeys: [key()] }, (client) => {
      client.on("error", () => {});
      client
        .on("authentication", (ctx) => {
          if (
            ctx.method === "password" &&
            ctx.password === "fixture" &&
            ctx.username === "tester"
          ) {
            auth++;
            ctx.accept();
          } else ctx.reject(["password"]);
        })
        .on("ready", () =>
          client.on("session", (accept) => {
            const session = accept();
            session.on("pty", (ok) => ok());
            session.on("shell", (ok) => {
              shells++;
              const stream = ok();
              stream.on("error", () => {});
              stream.write("TRON_TEST_HOST\r\n$ ");
              stream.on("data", (data: Buffer) => stream.write(data));
            });
          }),
        );
    });
  const server = makeHost();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await page.goto(await tron.invite());
    await expect(page.locator(".xterm-screen").first()).toBeVisible();
    await page.evaluate(() =>
      window.dispatchEvent(new Event("tron:open-ssh-modal")),
    );
    const connect = page.locator(sel.connectPage);
    const address = `tester@127.0.0.1:${port}`;
    await page.locator(sel.remoteAddress).fill(address);
    await connect.getByRole("button", { name: /^Options for/ }).first().click();
    await connect.getByLabel("Password", { exact: true }).fill("fixture");
    await connect.getByRole("button", { name: "Test", exact: true }).click();
    await expect(page.locator(sel.hostKey)).toContainText("SHA256:");
    expect(auth).toBe(0);
    await connect.getByRole("button", { name: "It matches, test" }).click();
    await expect(connect.locator(".connect-end")).toContainText("Signed in as tester");
    expect(shells).toBe(0);
    await connect.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(connect).toBeHidden();
    const shell = page.locator(".xterm-screen:visible").last();
    await expectScreen(shell).toContain("TRON_TEST_HOST");
    await page.reload();
    await expectScreen(shell).toContain("TRON_TEST_HOST");
    await shell.click();
    await page.keyboard.type("resumed-ssh");
    await expectScreen(shell).toContain("resumed-ssh");
    expect(shells).toBe(1);
    expect(auth).toBe(2);
  } finally {
    server.close();
  }
});
