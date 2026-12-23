import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { keyOf } from "../helpers/keys";
import { sel } from "../helpers/selectors";
import { asks, oldConsole, print, runsNode } from "../helpers/shell";
import { expectScreen, firstSession, screenText } from "../helpers/screen";
import { waitForTerminalOutput } from "../helpers/wait";

/** How far a picture has to move to lie over another one, in pixels to the right and down. */
const moved = (page: Page, before: Buffer, after: Buffer) =>
  page.evaluate(
    async (pictures) => {
      const [a, b] = await Promise.all(
        pictures.map(async (data) => {
          const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
          const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          canvas.drawImage(image, 0, 0);
          return canvas.getImageData(0, 0, image.width, image.height);
        }),
      );
      let best = { apart: Infinity, by: [0, 0] };
      for (let dx = -3; dx <= 3; dx++)
        for (let dy = -3; dy <= 3; dy++) {
          let apart = 0;
          for (let y = 3; y < a.height - 3; y++)
            for (let x = 3; x < a.width - 3; x++)
              apart += Math.abs(a.data[(y * a.width + x) * 4 + 1] - b.data[((y - dy) * a.width + x - dx) * 4 + 1]);
          if (apart < best.apart) best = { apart, by: [dx, dy] };
        }
      return best.by;
    },
    [before.toString("base64"), after.toString("base64")],
  );

const fastWebgl = () => !!document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });

/** A PNG of one colour, which zlib makes small however many pixels it has. */
function flatPng(width: number, height: number, colour: number[]) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const frame = Buffer.alloc(body.length + 8);
    frame.writeUInt32BE(data.length);
    body.copy(frame, 4);
    frame.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return frame;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(colour, 1 + x * 3);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const NO_PICTURES = "The console that comes with Windows answers programs itself and keeps pictures to itself.";

test.describe("Terminal", () => {
  test.beforeEach(async ({ page }) => {
    // Wait for the terminal and the box to be ready
    await expect(page.locator(".xterm-screen")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(sel.boxText)).toBeVisible({ timeout: 10_000 });
  });

  test("can type a command and see output in terminal", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    // Type an echo command
    await textarea.click();
    await textarea.fill("echo hello_tron_test");

    // Press Enter to execute
    await textarea.press("Enter");

    // Wait for the terminal output to contain the echoed string
    await waitForTerminalOutput(page, "hello_tron_test", 15_000);

    expect(await screenText(page.locator(".xterm-screen"))).toContain("hello_tron_test");
  });

  test("can run multiple commands sequentially", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    // Run first command
    await textarea.click();
    await textarea.fill("echo first_cmd_output");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "first_cmd_output", 15_000);

    // Run second command
    await textarea.click();
    await textarea.fill("echo second_cmd_output");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "second_cmd_output", 15_000);

    // Both outputs should be in the terminal
    const xtermContent = await screenText(page.locator(".xterm-screen"));
    expect(xtermContent).toContain("first_cmd_output");
    expect(xtermContent).toContain("second_cmd_output");
  });

  test("the box empties after command submission", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    await textarea.click();
    await textarea.fill("echo clear_test");
    await textarea.press("Enter");

    // After submitting, the textarea should be cleared
    await expect(textarea).toHaveValue("", { timeout: 5_000 });
  });

  test("terminal shows shell prompt on launch", async ({ page }) => {
    // The terminal should have rendered some content (shell prompt)
    // Wait a bit for the shell to initialize and print a prompt
    await page.waitForTimeout(3_000);

    // The terminal should not be completely empty after shell init
    expect((await screenText(page.locator(".xterm-screen"))).trim().length).toBeGreaterThan(0);
  });

  test("clear terminal command works", async ({ page }) => {
    const textarea = page.locator(sel.boxText);

    // First, put some content in the terminal
    await textarea.click();
    await textarea.fill("echo unique_marker_12345");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "unique_marker_12345", 15_000);

    // Now clear the terminal
    await textarea.click();
    await textarea.fill("clear");
    await textarea.press("Enter");

    // Wait a moment for the clear to take effect
    await page.waitForTimeout(2_000);

    // After clear, the unique marker should no longer be visible
    expect(await screenText(page.locator(".xterm-screen"))).not.toContain("unique_marker_12345");
  });

  test("a terminal on screen draws with WebGL, and with the DOM when the context is lost, without moving", async ({
    page,
  }) => {
    test.skip(!(await page.evaluate(fastWebgl)), "WebGL runs in software here, so terminals keep the DOM renderer");
    // Tabs are not in the page in the order they were opened.
    const first = page.locator(`[data-pane-session="${await firstSession(page)}"] .shell-screen`);
    await expect(first).toHaveAttribute("data-renderer", "webgl");
    const size = () => first.locator(".xterm-screen").evaluate((screen) => [screen.style.width, screen.style.height]);
    const before = await size();
    await page.locator(sel.boxText).fill("clear; yes 'Hamburgefonstiv 0123 ' | tr -d '\\n' | head -c $((COLUMNS * 3))");
    await page.keyboard.press("Enter");
    await waitForTerminalOutput(page, "Hamburgefonstiv 0123 Hamburgefonstiv", 15_000);
    await page.waitForTimeout(300);
    const { x, y, width } = (await first.locator(".xterm-screen").boundingBox())!;
    const ends = () => Promise.all([x, x + width - 200].map((left) => page.screenshot({ clip: { x: Math.round(left), y: Math.round(y), width: 200, height: 54 } })));
    const [left, right] = await ends();

    await first.locator(".xterm-screen canvas").evaluateAll((canvases) => {
      for (const canvas of canvases as HTMLCanvasElement[]) {
        canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      }
    });
    await expect(first).not.toHaveAttribute("data-renderer", /./, { timeout: 10_000 });
    expect(await size()).toEqual(before);
    const [leftNow, rightNow] = await ends();
    expect([await moved(page, left, leftNow), await moved(page, right, rightNow)]).toEqual([[0, 0], [0, 0]]);
    const textarea = page.locator(sel.boxText);
    await textarea.fill("echo after_the_loss");
    await textarea.press("Enter");
    await waitForTerminalOutput(page, "after_the_loss", 15_000);

    await page.locator(sel.tabCreate).click();
    await expect(page.locator(".workspace-tab")).toHaveCount(2);
    await expect(page.locator(".workspace-tab[data-active] .shell-screen")).toHaveAttribute("data-renderer", "webgl");
    await expect(first).not.toHaveAttribute("data-renderer", /./);
  });

  test("going back and forth between two sessions makes no new context, and each shows its own screen", async ({ page }) => {
    test.skip(!(await page.evaluate(fastWebgl)), "WebGL runs in software here, so terminals keep the DOM renderer");
    const box = page.locator(`${sel.boxText}:visible`);
    const active = page.locator(".workspace-tab[data-active] .shell-screen");
    const fill = async (background: number) => {
      await box.fill(`bash -c 'printf "\\e[?1049h\\e[${background}m\\e[2J"; sleep 600'`);
      await box.press("Enter");
      await expect(active).toHaveAttribute("data-renderer", "webgl");
    };
    await fill(41);
    await page.locator(sel.tabCreate).click();
    await expect(page.locator(".workspace-tab")).toHaveCount(2);
    await fill(42);
    await expect(page.locator('.shell-screen[data-renderer="webgl"]')).toHaveCount(2);

    const contexts = await page.evaluateHandle(() => {
      const made = { count: 0 };
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof getContext>) {
        if (args[0] === "webgl2") made.count++;
        return getContext.apply(this, args);
      } as typeof getContext;
      return made;
    });
    const middle = async () => {
      const png = (await active.screenshot()).toString("base64");
      return page.evaluate(async (png) => {
        const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: "image/png" }));
        const canvas = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
        canvas.drawImage(picture, 0, 0);
        const [red, green] = canvas.getImageData(picture.width >> 1, picture.height >> 1, 1, 1).data;
        return red > green ? "red" : "green";
      }, png);
    };
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press(keyOf(i % 2 ? "switchTab2" : "switchTab1"));
      await expect.poll(middle).toBe(i % 2 ? "green" : "red");
    }
    expect(await contexts.evaluate((made) => made.count)).toBe(0);
  });

  test("programs learn that pictures show, and a sixel and an iTerm picture appear where they were printed", async ({
    page,
    electronApp,
  }) => {
    test.skip(oldConsole, NO_PICTURES);
    const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
    fs.writeFileSync(path.join(home, "red.sixel"), `\x1bP0;1;0q"1;1;64;36#1;2;100;0;0${Array(6).fill("#1!64~").join("-")}\x1b\\`);
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC";
    fs.writeFileSync(path.join(home, "blue.iterm"), `\x1b]1337;File=inline=1;size=69;width=8;height=4;preserveAspectRatio=0:${png}\x07`);
    const textarea = page.locator(sel.boxText);
    const run = async (command: string) => {
      await textarea.fill(command);
      await textarea.press("Enter");
    };

    await run(asks(home, "\x1b[c", "c"));
    await expectScreen(page.locator(".xterm-screen"), 15_000).toContain(String.raw`answer:"\u001b[?62;4;9;22c"`);

    await run(`${print("red.sixel")}; ${print("blue.iterm")}`);
    const colours = () =>
      page.locator(".xterm-image-layer").evaluate((layer: HTMLCanvasElement) => {
        const pixels = layer.getContext("2d")!.getImageData(0, 0, layer.width, layer.height).data;
        let red = 0;
        let blue = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] > 200 && pixels[i + 2] < 50) red++;
          if (pixels[i] < 50 && pixels[i + 2] > 200) blue++;
        }
        return { red, blue };
      });
    await expect.poll(async () => (await colours()).red, { timeout: 15_000 }).toBe(64 * 36);
    await expect.poll(async () => (await colours()).blue).toBeGreaterThan(64 * 18 * 3);

    // The pictures take Tron's own marks no more than they did before.
    await run("false");
    await expect(page.locator(".failed-mark")).toHaveCount(1);
  });

  test("a photo from a phone is made smaller, and a picture that cannot be shown leaves a note", async ({
    page,
    electronApp,
  }) => {
    test.skip(oldConsole, NO_PICTURES);
    const home = await electronApp.evaluate(({ app }) => app.getPath("home"));
    const photo = flatPng(4000, 3000, [0, 160, 0]);
    const sequence = `\x1b]1337;File=inline=1;size=${photo.length};width=20:${photo.toString("base64")}\x07`;
    fs.writeFileSync(path.join(home, "photo.iterm"), sequence);
    const textarea = page.locator(sel.boxText);
    fs.writeFileSync(path.join(home, "none.iterm"), "\x1b]1337;File=inline=1;size=3:AAAA\x07");
    await textarea.fill(`${print("photo.iterm")}; ${print("none.iterm")}`);
    await textarea.press("Enter");

    await expectScreen(page.locator(".xterm-screen"), 15_000).toContain("[picture not shown: PNG, JPEG and GIF only]");
    const green = () =>
      page.locator(".xterm-image-layer").evaluate((layer: HTMLCanvasElement) => {
        const pixels = layer.getContext("2d")!.getImageData(0, 0, layer.width, layer.height).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 50 && pixels[i + 1] > 120 && pixels[i + 2] < 50) count++;
        return count;
      });
    await expect.poll(green).toBe(160 * 120);
  });
});

test("a terminal goes on after everything up to its last cell was erased, which some programs do to clear the screen", async ({ page }) => {
  const screen = page.locator(".xterm-screen").locator("visible=true").first();
  const run = async (line: string) => {
    await page.locator(sel.boxText).fill(line);
    await page.locator(sel.boxText).press("Enter");
  };
  await expectScreen(screen).toMatch(/\S/);
  await run(runsNode(test.info().outputPath(), 'process.stdout.write("before\\n\\x1b[999;999H\\x1b[1J"); setTimeout(() => console.log("\\x1b[Hafter-it"), 300);'));
  await expectScreen(screen).toContain("after-it");
  await expectScreen(screen).not.toContain("before");
  await run("echo still-$((40+2))");
  await expectScreen(screen).toContain("still-42");
});
