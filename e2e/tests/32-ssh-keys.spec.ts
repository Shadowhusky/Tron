import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import ssh2 from "ssh2";
import { expect, test } from "../fixtures/app";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { expectTidy } from "../helpers/tidy";
import { sshKey } from "../../src/__tests__/fixtures/sshKeys";

// A machine that takes nothing but one key, as many servers do.

const mine = sshKey({ passphrase: "open sesame", cipher: "aes256-ctr", rounds: 16 });
const open = sshKey();
let server: ssh2.Server;
let address = "";

test.beforeAll(async () => {
  const taken = [mine, open].map((pair) => ssh2.utils.parseKey(pair.public)).map((key) => (key as ssh2.ParsedKey).getPublicSSH());
  server = new ssh2.Server({ hostKeys: [sshKey().private] }, (client) => {
    client.on("error", () => {});
    client
      .on("authentication", (ctx) => {
        if (ctx.method === "publickey" && taken.some((key) => key.equals(ctx.key.data))) ctx.accept();
        else ctx.reject(["publickey"]);
      })
      .on("ready", () =>
        client.on("session", (accept) => {
          const session = accept();
          session.on("pty", (ok) => ok());
          session.on("shell", (ok) => void ok().write("LET_IN_WITH_A_KEY\r\n$ "));
        }),
      );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = `sam@127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => void server.close());

/** The home of the app under test, which never uses the agent of whoever runs the tests. */
async function keysOf(home: string, name: string, text: string) {
  const folder = path.join(home, ".ssh");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "config"), "Host *\n  IdentityAgent none\n");
  fs.writeFileSync(path.join(folder, name), text, { mode: 0o600 });
}

test("a machine lets in whoever has the right key in ~/.ssh, without a word typed", async ({ page, electronApp }) => {
  await keysOf(await electronApp.evaluate(({ app }) => app.getPath("home")), "id_ed25519", open.private);
  await page.locator(sel.connectMachine).click();
  await page.locator(sel.remoteAddress).fill(address);
  await page.keyboard.press("Enter");
  await expect(page.locator(sel.hostKey)).toContainText("SHA256:");
  await expectTidy(page, "the key of a new machine");
  await page.locator(sel.hostKey).getByRole("button", { name: /It matches/ }).click();
  await expect(page.locator(sel.connectPage)).toBeHidden();
  await expectScreen(page.locator(".xterm-screen").locator("visible=true")).toContain("LET_IN_WITH_A_KEY");
});

test("a locked key is named, and its passphrase is all that is missing", async ({ page, electronApp }) => {
  await keysOf(await electronApp.evaluate(({ app }) => app.getPath("home")), "id_ed25519", mine.private);
  await page.locator(sel.connectMachine).click();
  const connect = page.locator(sel.connectPage);
  await page.locator(sel.remoteAddress).fill(address);
  await page.keyboard.press("Enter");
  await page.locator(sel.hostKey).getByRole("button", { name: /It matches/ }).click();
  await expect(connect.locator(".connect-end")).toContainText("yours at ~/.ssh/id_ed25519 is locked. Type its passphrase.");
  await expect(connect.getByLabel("Passphrase", { exact: true })).toBeFocused();
  await expectTidy(page, "a key that is locked");
  await page.keyboard.type("open sesame");
  await page.keyboard.press("Enter");
  await expect(connect).toBeHidden();
  await expectScreen(page.locator(".xterm-screen").locator("visible=true")).toContain("LET_IN_WITH_A_KEY");
});
