import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { isAgentRequest, startModel, type Answer } from "../helpers/model";
import { openPhone } from "../helpers/phone";
import { pastePictures } from "../helpers/pictures";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { useServer } from "../helpers/settings";
import { onWindows } from "../helpers/shell";

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const box = (page: Page) => page.locator(sel.boxText).locator("visible=true").first();
const picture = (page: Page) => page.locator(`${sel.box} .picture`);
const note = (page: Page) => page.locator('[data-testid="box-note"]');

let model: Awaited<ReturnType<typeof startModel>>;
let asked: string[];
/** A model that answers so, in turn. */
const startAnswers = async (name: string, answer: (n: number) => string | Answer) => {
  asked = [];
  model = await startModel([name], (request) => {
    if (!isAgentRequest(request)) return "Pictures";
    asked.push(request);
    return answer(asked.length);
  });
  return model.address;
};
test.afterEach(() => model?.stop());

/** What came with the request itself, in the message after the instructions. */
const partsOf = (request: string) => (JSON.parse(request).messages[1].content as { type: string; text?: string; image_url?: { url: string } }[]);

test("a pasted screenshot shows up, whatever the model is called, and the agent gets it with its tools", async ({ page }) => {
  await useServer(page, await startAnswers("nobody-knows-me", (n) => JSON.stringify(n === 1 ? { tool: "list_dir", path: "/" } : { tool: "final_answer", content: "A red square." })), "nobody-knows-me");
  await box(page).click();
  await pastePictures(page, [[3000, 1500]]);
  await expect(picture(page)).toHaveCount(1);
  await expect(note(page)).toBeHidden();
  // Its place in the row has its own proportions.
  const place = (await picture(page).boundingBox())!;
  expect(place.width / place.height).toBeCloseTo(2, 1);

  await box(page).fill("What is in here?");
  await box(page).press("Enter");
  await expect(page.locator(".answer")).toContainText("A red square.", { timeout: 20_000 });
  // Both steps saw it, and it was made small enough on the way.
  expect(asked).toHaveLength(2);
  for (const request of asked) expect(partsOf(request).map(({ type }) => type)).toEqual(["text", "image_url"]);
  const size = await page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, partsOf(asked[0])[1].image_url!.url);
  expect(size).toEqual([2048, 1024]);
  await expect(page.locator(".thread-body .picture")).toHaveCount(1);

  // A follow-up can still mean it.
  await box(page).fill("And which colour is the frame?");
  await box(page).press("Enter");
  await expect.poll(() => asked.length).toBe(3);
  expect(partsOf(asked[2]).map(({ type }) => type)).toEqual(["text", "image_url"]);
});

test("Enter waits for a picture that is still made ready", async ({ page }) => {
  await useServer(page, await startAnswers("quick", () => JSON.stringify({ tool: "final_answer", content: "Seen." })), "quick");
  await box(page).click();
  await pastePictures(page, [[5000, 4000], [4000, 5000]]);
  await box(page).press("Enter");
  await expect(page.locator(".answer")).toContainText("Seen.", { timeout: 20_000 });
  expect(partsOf(asked[0]).map(({ type }) => type)).toEqual(["text", "image_url", "image_url"]);
});

test("a model that takes no pictures says so in plain words, and nothing is lost", async ({ page }) => {
  await useServer(page, await startAnswers("only-reads", (n) => (n === 1 ? { refuse: "image input is not supported - hint: if this is unexpected, you may need to provide the mmproj" } : JSON.stringify({ tool: "final_answer", content: "Now I see it." }))), "only-reads");
  await box(page).click();
  await pastePictures(page, [[800, 600]]);
  await expect(picture(page)).toHaveCount(1);
  await box(page).fill("Look at this");
  await box(page).press("Enter");
  const ending = page.locator('.step[data-kind="ending"]');
  await expect(ending).toContainText("only-reads can’t look at", { timeout: 20_000 });
  await ending.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".answer")).toContainText("Now I see it.", { timeout: 20_000 });
  expect(partsOf(asked[1]).map(({ type }) => type)).toEqual(["text", "image_url"]);
  // From now on it says so before anything is sent.
  await pastePictures(page, [[800, 600]]);
  await expect(note(page)).toContainText("only-reads can’t look at images.");
  await note(page).getByRole("button").click();
  await expect(page.locator(sel.modelMenu)).toBeVisible();
});

test("a press shows a picture in full, and it goes back into its row", async ({ page }) => {
  await box(page).click();
  await pastePictures(page, [[1600, 900], [600, 1200]]);
  await expect(picture(page)).toHaveCount(2);
  await picture(page).first().locator("button").first().click();
  const whole = page.locator(".picture-whole img");
  await expect.poll(async () => (await whole.boundingBox())!.width).toBeGreaterThan(900);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => { const at = (await whole.last().boundingBox())!; return at.height / at.width; }).toBeCloseTo(2, 1);
  await page.keyboard.press("Escape");
  await expect(whole).toHaveCount(0);
  await expect(box(page)).toBeFocused();
  await picture(page).first().hover();
  await picture(page).first().getByRole("button", { name: /^Remove/ }).click();
  await expect(picture(page)).toHaveCount(1);
});

test("two fingers make a picture larger, one moves it, and a tap brings all of it back", async ({ browser }) => {
  test.skip(onWindows, "The server's own shell needs a Unix home folder here");
  const tron = await TestServer.start();
  const { page, context } = await openPhone(browser, { width: 393, height: 760 });
  try {
    await page.goto(await tron.invite());
    await box(page).tap();
    await pastePictures(page, [[1600, 900]]);
    await picture(page).locator("button").first().tap();
    const whole = page.locator(".picture-whole img");
    const settled = async () => {
      let last = "";
      await expect.poll(async () => { const now = JSON.stringify(await whole.boundingBox()); const is = now === last; last = now; return is; }, { intervals: [150] }).toBe(true);
      return (await whole.boundingBox())!;
    };
    const small = await settled();
    const cdp = await context.newCDPSession(page);
    /** Fingers that go from their first places to their last ones. */
    const move = async (from: number[][], to: number[][], steps = 12) => {
      const at = (i: number) => from.map(([x, y], id) => ({ id, x: x + ((to[id][0] - x) * i) / steps, y: y + ((to[id][1] - y) * i) / steps }));
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
      for (let i = 1; i <= steps; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
      await page.waitForTimeout(100);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(steps) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const { y } = small;
    const row = y + small.height / 2;
    await move([[170, row], [220, row]], [[45, row], [345, row]]);
    const large = await settled();
    expect(large.width / small.width).toBeGreaterThan(5);
    expect(large.width / small.width).toBeLessThan(7);
    await move([[300, row]], [[100, row - 40]]);
    const moved = await settled();
    expect(moved.width).toBeCloseTo(large.width, 0);
    expect(moved.x).toBeCloseTo(large.x - 200, -1);
    expect(moved.y).toBeCloseTo(large.y - 40, -1);
    // It never leaves the window.
    for (let i = 0; i < 6; i++) await move([[380, row]], [[10, row]], 4);
    expect((await settled()).x + large.width).toBeCloseTo(393, 0);

    await page.touchscreen.tap(200, row);
    expect(await settled()).toEqual(small);
    // Too small, it comes back by itself. Then a tap puts it into its row, and so does a pull.
    await move([[100, row], [300, row]], [[180, row], [220, row]]);
    expect(await settled()).toEqual(small);
    await page.touchscreen.tap(200, row);
    await expect(whole).toHaveCount(0);
    await picture(page).locator("button").first().tap();
    await settled();
    await move([[200, row]], [[200, row + 220]]);
    await expect(whole).toHaveCount(0);
  } finally {
    await context.close();
    await tron.end();
  }
});

test("a long text goes along as one piece, and a press puts it into the box", async ({ page }) => {
  await box(page).click();
  const log = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");
  await pastePictures(page, [], log);
  const chip = page.locator(".attachment");
  await expect(chip).toContainText("Pasted text, 40 lines");
  await expect(box(page)).toHaveValue("");
  await chip.locator("button").first().click();
  await expect(chip).toHaveCount(0);
  await expect(box(page)).toHaveValue(log);
});

test("the text is meant when a program copies a picture of it as well", async ({ page }) => {
  await box(page).click();
  await pastePictures(page, [[400, 200]], "Tea\t4");
  await page.waitForTimeout(300);
  await expect(picture(page)).toHaveCount(0);
});

test("another file that is dropped next to the terminal is named in the text", async ({ page }) => {
  const file = path.join(test.info().outputDir, "notes for today.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "x");
  const input = await page.evaluateHandle(() => document.body.appendChild(Object.assign(document.createElement("input"), { type: "file" })));
  await input.setInputFiles(file);
  await page.locator(sel.box).locator("visible=true").evaluate((el, input) => {
    const data = new DataTransfer();
    for (const one of (input as HTMLInputElement).files ?? []) data.items.add(one);
    for (const type of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  }, input);
  await expect.poll(() => box(page).inputValue()).toContain("notes for today.md");
});
