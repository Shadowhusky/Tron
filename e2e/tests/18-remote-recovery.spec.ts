import { test, expect, type WebSocketRoute } from "@playwright/test";
import { generateKeyPairSync } from "node:crypto";
import ssh2 from "ssh2";
import type { AddressInfo } from "node:net";
const url = process.env.TRON_TEST_URL || "";
test.skip(
  !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url),
  "Requires an isolated loopback Tron server",
);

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
  await page.routeWebSocket(/\/ws\?token=/, (ws) => {
    peer = ws;
    if (ws.url().includes("resume=")) resume = true;
    ws.connectToServer();
  });
  await page.goto(url);
  const screen = page.locator(".xterm-screen").first();
  await expect(screen.locator(".xterm-rows")).not.toHaveText(/^\s*$/);
  await page.getByLabel("Web connection details").first().click();
  await expect(page.getByText("Round trip")).toBeVisible();
  await page.keyboard.press("Escape");
  await screen.click();
  await page.keyboard.type(
    "printf 'before-%d\\n' 417; sleep 0.25; printf 'after-%d\\n' 513",
  );
  await page.keyboard.press("Enter");
  await expect(screen).toContainText("before-417");
  await peer!.close();
  await expect(screen).toContainText("after-513");
  expect(resume).toBe(true);
  for (const marker of ["before-417", "after-513"])
    expect((await screen.innerText()).split(marker).length).toBe(2);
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
              stream.on("data", (data) => stream.write(data));
            });
          }),
        );
    });
  const server = makeHost();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await page.goto(url);
    await expect(page.locator(".xterm-screen").first()).toBeVisible();
    await page.evaluate(() =>
      window.dispatchEvent(new Event("tron:open-ssh-modal")),
    );
    const dialog = page.getByRole("dialog", { name: "SSH Connection" });
    await dialog.getByLabel("Host", { exact: true }).fill("127.0.0.1");
    await dialog.getByLabel("Port", { exact: true }).fill(String(port));
    await dialog.getByLabel("Username").fill("tester");
    await dialog.getByRole("button", { name: "Password" }).click();
    await dialog.getByLabel("Password", { exact: true }).fill("fixture");
    await dialog.getByRole("button", { name: "Test", exact: true }).click();
    await expect(dialog.locator(".ssh-pin code")).toHaveText(/^SHA256:/);
    expect(auth).toBe(0);
    await dialog.getByRole("button", { name: "Trust & test" }).click();
    await expect(dialog.getByRole("status")).toContainText("Authenticated");
    expect(shells).toBe(0);
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(dialog).toBeHidden();
    const shell = page.locator(".xterm-screen:visible").last();
    await expect(shell).toContainText("TRON_TEST_HOST");
    await page.reload();
    await expect(shell).toContainText("TRON_TEST_HOST");
    await shell.click();
    await page.keyboard.type("resumed-ssh");
    await expect(shell).toContainText("resumed-ssh");
    expect(shells).toBe(1);
    expect(auth).toBe(2);
  } finally {
    server.close();
  }
});
