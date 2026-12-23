import { expect, test } from "@playwright/test";
import { isAgentRequest, startModel } from "../helpers/model";
import { pastePictures } from "../helpers/pictures";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { useServer } from "../helpers/settings";

// A phone on the same network opens Tron over plain http. Browsers keep a part of what they can do from such a page.

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM, args: ["--host-resolver-rules=MAP tron.lan 127.0.0.1"] } });

test("asking, queueing, pictures and copying work without a safe connection", async ({ page }) => {
  const server = await TestServer.start();
  const asked: string[] = [];
  const model = await startModel(["patient"], (request) => {
    if (!isAgentRequest(request)) return "Plain";
    asked.push(request);
    return { think: "It takes its time. ".repeat(60), say: JSON.stringify({ tool: "final_answer", content: `Answer ${asked.length}.` }) };
  });
  const broken: string[] = [];
  page.on("pageerror", (error) => broken.push(error.message));
  try {
    await page.goto((await server.invite("?skip-setup=true")).replace("127.0.0.1", "tron.lan"));
    expect(await page.evaluate(() => isSecureContext)).toBe(false);
    await expectScreen(page.locator(".xterm-screen:visible").first()).toMatch(/\S/);
    await useServer(page, model.address, "patient");

    const text = page.locator(sel.boxText);
    await text.click();
    await pastePictures(page, [[800, 600]]);
    await expect(page.locator(`${sel.box} .picture`)).toHaveCount(1);
    await text.fill("What is this?");
    await text.press("Enter");
    await expect(page.locator(sel.key)).toHaveText("Stop");
    await text.fill("And what comes next?");
    await text.press("Enter");
    await expect(page.locator(sel.queued)).toContainText("And what comes next?");
    await expect(page.locator(".answer").last()).toContainText("Answer 2.", { timeout: 30_000 });
    expect(asked[0]).toContain("image_url");

    // The clipboard belongs to whoever runs the tests.
    await page.evaluate(() => void (document.execCommand = () => !!Object.assign(window, { copied: (document.activeElement as HTMLTextAreaElement).value })));
    await page.getByRole("button", { name: "Copy", exact: true }).last().click();
    await expect.poll(() => page.evaluate(() => (window as { copied?: string }).copied)).toContain("Answer 2.");
    expect(broken).toEqual([]);
  } finally {
    model.stop();
    await server.end();
  }
});
