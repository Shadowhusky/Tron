import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents, type Turn } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { startModel } from "../helpers/model";
import { expectScreen, firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { TestServer } from "../helpers/server";
import { removeFolder } from "../helpers/shell";
import { expectTidy } from "../helpers/tidy";

/** What Claude Code and somebody say to each other in a terminal can be read as text, on the computer and on a phone. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

const TURNS: Record<string, Turn[]> = {
  "Fix the total in the cart": [
    { says: "I look at `src/cart.ts` and its tests first. Two things can go wrong there:\n\n- the **discount**, which is taken for each item\n- the rounding" },
    { uses: ["Read", { file_path: "/srv/shop/src/cart.ts" }], got: "1\texport const total = 1" },
    { uses: ["Bash", { command: "npm test -- --reporter=dot --run src/cart.test.ts 2>&1 | tail -40", description: "Run the tests of the cart" }], got: "2 failed", failed: true, takes: 4000 },
    { uses: ["AskUserQuestion", { questions: [{ question: "Round each item, or the sum?" }] }], got: 'Your questions have been answered: "Round each item, or the sum?"="The sum". You can now continue with these answers in mind.' },
    { uses: ["Bash", { command: "npm test", description: "Run the tests" }], got: "14 passed", asks: true },
    { ends: "The **discount** was taken twice.\n\n| Case | After |\n|---|---|\n| One item | 10.00 |\n\nIt is in `src/cart.ts`." },
  ],
  "Take your time": [{ uses: ["Bash", { command: "sleep 60" }], got: "", takes: 60_000 }],
};

const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const talk = (page: Page) => page.locator(sel.conversation).locator("visible=true");
const heading = (page: Page) => talk(page).locator(".thread-head h3").last();
const steps = (page: Page) => talk(page).locator(".thread-part").last().locator(".step-line");
const who = (page: Page) => talk(page).getByTestId("thread-who");
const toggle = (page: Page) => page.locator(sel.toggleConversation).locator("visible=true");
const box = (page: Page) => page.locator(sel.boxText).locator("visible=true");
const key = (page: Page) => page.locator(sel.key).locator("visible=true");
/** Lets go of the end with the wheel. From there on it goes up at once, for the wheel of a slow computer comes late and would look like a jump. */
async function letGo(page: Page, scroller: Locator) {
  await scroller.hover();
  await page.mouse.wheel(0, -200);
  await expect(talk(page).getByLabel("Go to the newest line")).toBeVisible();
  await page.waitForTimeout(500);
}
const goUp = (scroller: Locator, by: number) => scroller.evaluate((el, by) => el.scrollBy(0, -by), by);
async function run(page: Page, line: string) {
  await terminal(page).click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}
async function start(page: Page, line = "claude") {
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
  await run(page, line);
  await expectScreen(terminal(page), 15_000).toMatch(/^❯ ?$/m);
}

test.describe("in the app", () => {
  let profile: string;
  let agents: Agents;
  let app: ElectronApplication;
  let page: Page;
  test.beforeEach(async () => {
    profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
    agents = new Agents(path.join(profile, "home"));
    agents.turns(TURNS);
  });
  test.afterEach(async () => {
    await quitTron(app);
    removeFolder(profile);
  });
  async function open(more = {}) {
    fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal", ...more }));
    app = await launchTron(profile, agents.env);
    page = await app.firstWindow();
    page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
  }

  test("it stands beside the terminal, step by step, with what is asked and answered", async () => {
    await open();
    await start(page);
    await toggle(page).click();
    await expect(heading(page)).toHaveText("A new conversation");
    await run(page, "Fix the total in the cart");
    await expect(heading(page)).toHaveText("Fix the total in the cart");
    await expect(steps(page).last()).toHaveText(/^Run the tests of the cart/);
    // Sent while it works.
    await run(page, "Leave the discount as it is");
    await expectScreen(terminal(page)).toContain("Do you want to proceed?");
    await expect(talk(page).locator(".thread-message li strong")).toHaveText("discount");
    await expect(steps(page)).toHaveText(["Read src/cart.ts", /^Run the tests of the cart2 failed$/, "Leave the discount as it isAdded", "The sumYour answer", "Run npm testWaiting for you"]);
    await expect(page.locator(".session-row")).toContainText("Needs you");
    await expectTidy(page, "a question in the conversation of Claude Code");
    await look(page, "their-words-asks");
    await terminal(page).click();
    await page.keyboard.press("Enter");
    await expect(talk(page).locator(".answer table td").last()).toHaveText("10.00");
    await expect(steps(page).last()).toHaveText("Ran npm test14 passed");
    await expect(talk(page).locator(".spinner")).toHaveCount(0);
    // What a long command was for stands there, and the command below it.
    await steps(page).nth(1).click();
    await expect(talk(page).locator(".step-body")).toContainText("--reporter=dot");
    await expectTidy(page, "the conversation of Claude Code");
    await look(page, "their-words");

    await run(page, "/clear");
    await expect(heading(page)).toHaveText("A new conversation");
    await run(page, "And the checkout?");
    await expect(heading(page)).toHaveText("And the checkout?");
    // It has ended, and what it said can still be read until the sheet is closed.
    await page.keyboard.press("Control+c");
    await expectScreen(terminal(page)).toContain("Resume this session with");
    await page.waitForTimeout(5_000);
    await expect(heading(page)).toHaveText("And the checkout?");
    await toggle(page).or(page.getByTestId("agent-minimize")).first().click();
    await toggle(page).click();
    await expect(heading(page)).toHaveText("Ask about this terminal");
    await expect(who(page)).toHaveCount(0);
  });

  test("a long one is read from its end, and what was said before comes in above without a jump", async () => {
    await open();
    const cwd = fs.realpathSync.native(agents.home);
    const id = agents.keeps(cwd, Array.from({ length: 700 }, (_, i) => [`Request ${i}`, `Answer ${i}. ${"It goes on for a while. ".repeat(20)}`]));
    await start(page, `claude --resume ${id}`);
    await toggle(page).click();
    await expect(heading(page)).toHaveText("Request 699");
    const scroller = talk(page).locator(".thread-scroll");
    const count = () => talk(page).locator(".thread-part").count();
    const before = await count();
    expect(before).toBeLessThan(400);
    /** Which request is the first on the screen, and where it begins. */
    const first = () =>
      scroller.evaluate((el) => {
        const { top } = el.getBoundingClientRect();
        const part = [...el.querySelectorAll(".thread-part")].find((one) => one.getBoundingClientRect().bottom > top + 1)!;
        return { text: part.querySelector("h3")!.textContent, y: part.getBoundingClientRect().top };
      });
    const placeOf = (text: string | null) =>
      scroller.evaluate((el, text) => [...el.querySelectorAll(".thread-part")].find((one) => one.querySelector("h3")!.textContent === text)!.getBoundingClientRect().top, text);
    const begins = talk(page).getByText("The conversation begins here.");
    await letGo(page, scroller);
    // The first pieces come in while the page is slow. Then sections get their real heights one after the other.
    const cdp = await page.context().newCDPSession(page);
    const slowBy = (rate: number) => cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await slowBy(12);
    for (let i = 0; i < 300 && !((await begins.count()) && (await scroller.evaluate((el) => !el.scrollTop))); i++) {
      if (i === 20) await slowBy(1);
      await goUp(scroller, 4_000);
      await page.waitForTimeout(60);
      const was = await first();
      await page.waitForTimeout(200);
      // Whole pixels are lost where heights have parts of them. Nobody sees that.
      expect(Math.abs((await placeOf(was.text)) - was.y), `${was.text} has moved`).toBeLessThan(2.5);
    }
    await expect(begins).toBeInViewport();
    expect(await count()).toBe(700);
    await expect(talk(page).locator(".thread-head h3").first()).toHaveText("Request 0");
    await look(page, "their-words-begins");
    // Whoever asks something else wants to see what becomes of it.
    await run(page, "And now?");
    await expect(heading(page)).toHaveText("And now?");
    await expect(heading(page)).toBeInViewport();
  });

  test("a request that goes on for hours shows its last steps, and the others come in above without a jump", async () => {
    await open();
    const asked = `Make the tests of the whole shop pass. ${"Look at every part of it, one after the other. ".repeat(8)}Tell me what was wrong.`;
    const did = Array.from({ length: 900 }, (_, i): Turn => ({ uses: ["Bash", { command: `npm test part-${i}` }], got: `${i} passed\n${"x".repeat(20_000)}` }));
    const id = agents.keeps(fs.realpathSync.native(agents.home), [["Before that", "Yes."], [asked, did]]);
    await start(page, `claude --resume ${id}`);
    await toggle(page).click();
    // Safari does not hold the view by itself when something comes in above it. So Tron draws everything there, and nothing is only estimated.
    await page.addStyleTag({ content: ".thread-scroll { overflow-anchor: none !important; } .thread-body { content-visibility: visible !important; }" });
    await expect(heading(page)).toHaveText(`${asked.slice(0, 200)}…`);
    const scroller = talk(page).locator(".thread-scroll");
    const fold = talk(page).locator('.thread-part[data-last] .step[data-kind="fold"]');
    const rows = talk(page).locator('.thread-part[data-last] .step:not([data-kind="fold"])');
    await expect(fold).toHaveText(/^\d+\+ earlier steps$/);
    await expect(rows).toHaveCount(60);
    await expect(rows.last()).toHaveText("Ran npm test part-899899 passed");
    await expect(rows.last()).toBeInViewport();
    await expectTidy(page, "a request that goes on for hours");
    await look(page, "their-words-long");

    /** The rows that can be seen, and where. */
    const seen = () =>
      scroller.evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return [...el.querySelectorAll<HTMLElement>('.step:not([data-kind="fold"]) .step-name')]
          .map((name) => ({ text: name.textContent!, y: Math.round(name.getBoundingClientRect().top) }))
          .filter(({ y }) => y > top + 90 && y < bottom - 200);
      });
    const stays = async (was: Awaited<ReturnType<typeof seen>>) => {
      const now = new Map((await seen()).map(({ text, y }) => [text, y]));
      expect(was.length).toBeGreaterThan(3);
      for (const { text, y } of was) expect([text, now.get(text)]).toEqual([text, expect.closeTo(y, -0.5)]);
    };
    await rows.nth(20).locator("button").click();
    await expect(rows.nth(20)).toHaveAttribute("data-open");
    await letGo(page, scroller);
    const begins = talk(page).getByText("The conversation begins here.");
    let presses = 0;
    for (let i = 0; i < 400 && !((await begins.count()) && (await scroller.evaluate((el) => !el.scrollTop))); i++) {
      if (/earlier/.test((await fold.textContent()) ?? "") && (await fold.evaluate((el) => el.getBoundingClientRect().top > el.closest(".thread-scroll")!.getBoundingClientRect().top + 60))) {
        const was = await seen();
        await fold.locator("button").click();
        await stays(was);
        presses++;
      }
      await goUp(scroller, 1_500);
      await page.waitForTimeout(80);
      const was = await seen();
      await page.waitForTimeout(150);
      if (was.length > 3) await stays(was);
    }
    await expect(begins).toBeInViewport();
    expect(presses).toBeLessThan(5);
    await expect(heading(page)).toHaveText(asked);
    await expect(fold).toHaveText("900 steps");
    await expect(rows).toHaveCount(900);
    await expect(rows.first()).toHaveText("Ran npm test part-020 s");
    // The one that was opened is still open, and no other.
    await expect(talk(page).locator(".step[data-open] .step-name")).toHaveText("npm test part-860");
    await look(page, "their-words-long-begins");
    await fold.locator("button").click();
    await expect(rows).toHaveCount(60);
    await expect(fold).toHaveText("840 earlier steps");
  });

  test("steps that are far above go out of sight while somebody follows a long request", async () => {
    await open();
    agents.turns({ "Run them all": Array.from({ length: 260 }, (_, i): Turn => ({ uses: ["Bash", { command: `npm test part-${i}` }], got: `${i} passed`, takes: 20 })).concat({ ends: "All of them pass." }) });
    await start(page);
    await toggle(page).click();
    await run(page, "Run them all");
    await expect(heading(page)).toHaveText("Run them all");
    const rows = talk(page).locator('.thread-part[data-last] .step:not([data-kind="fold"])');
    let most = 0;
    while (!(await talk(page).locator(".answer").count())) {
      most = Math.max(most, await rows.count());
      if (most > 5) await expect(rows.last()).toBeInViewport();
      await page.waitForTimeout(100);
    }
    expect(most).toBeGreaterThan(60);
    expect(most).toBeLessThan(200);
    await expect(talk(page).locator('.thread-part[data-last] .step[data-kind="fold"]')).toHaveText(/^1\d\d earlier steps$/);
    await expect(talk(page).locator(".answer")).toContainText("All of them pass.");
    await expect(talk(page).locator(".answer")).toBeInViewport();
  });

  test("somebody writes to it from a phone below its own words, and stops it there", async ({ browser }) => {
    await open();
    await start(page);
    await run(page, "What is in this folder?");
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      const thread = phone.locator('[data-sheet="thread"]').locator("visible=true");
      // It opens with the words, and with the terminal once somebody has preferred that.
      await expect(thread).not.toHaveAttribute("inert", { timeout: 15_000 });
      await expect(heading(phone)).toHaveText("What is in this folder?");
      await expect(phone.locator(".terminal-keys")).toHaveCount(0);
      await toggle(phone).tap();
      await expect(phone.locator(".terminal-keys")).toBeVisible();
      await expectScreen(terminal(phone)).toContain("I looked into this");
      await phone.reload();
      await expect(phone.locator(".terminal-keys")).toBeVisible({ timeout: 15_000 });
      await phone.waitForTimeout(1500);
      await expect(thread).toHaveAttribute("inert");
      await toggle(phone).tap();
      await expect(heading(phone)).toHaveText("What is in this folder?");
      await box(phone).fill("Fix the total in the cart");
      await key(phone).tap();
      await expect(heading(phone)).toHaveText("Fix the total in the cart");
      await expect(phone.getByTestId("agent-choices")).toContainText("Do you want to proceed?", { timeout: 15_000 });
      await expect(steps(phone).last()).toHaveText("Run npm testWaiting for you");
      await expectTidy(phone, "a question below the conversation on a phone");
      await look(phone, "their-words-phone-asks");
      const yes = phone.getByTestId("agent-choices").getByRole("button").first();
      await expect(yes).toHaveAttribute("data-counts");
      await yes.tap();
      await expect(talk(phone).locator(".answer table td").last()).toHaveText("10.00");
      await expectTidy(phone, "the conversation on a phone");
      await look(phone, "their-words-phone");

      await box(phone).fill("Take your time");
      await key(phone).tap();
      await expect(steps(phone).last()).toHaveText(/^Running\ssleep 60/);
      await expect(key(phone)).toHaveText("Stop");
      await key(phone).tap();
      await expect(talk(phone).getByText("Stopped running")).toBeVisible();
      await expect(key(phone)).not.toHaveText("Stop");
      await expectScreen(terminal(page)).toContain("Interrupted");
      await talk(phone).getByRole("button", { name: "Continue" }).tap();
      await expect(heading(phone)).toHaveText("Continue from where you stopped.");
    });
  });

  test("pictures can be seen: what somebody has sent, and what the agent has looked at", async ({ browser }) => {
    const shot = (name: string) => ({ type: "image", source: { type: "base64", media_type: "image/webp", data: fs.readFileSync(path.join(import.meta.dirname, `../../docs/design/app/${name}.webp`)).toString("base64") } });
    const shop = path.join(agents.home, "shop");
    fs.mkdirSync(shop);
    const id = agents.keeps(shop, [
      [[{ type: "text", text: "[Image #1] The key looks wrong on a phone" }, shot("phone-approval")], [
        { uses: ["Bash", { command: "node shoot.mjs", description: "Take a picture of the page" }], got: "out/page.png" },
        { uses: ["Read", { file_path: path.join(shop, "out/page.png") }], got: [shot("light")] },
        { uses: ["mcp__browser__compare", { before: "a", after: "b" }], got: [{ type: "text", text: "Two of 812 parts differ." }, shot("phone-approval"), shot("phone")] },
        { ends: "It has its colour back." },
      ]],
    ]);
    await open();
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    await run(page, `cd "${shop}"`);
    await start(page, `claude --resume ${id}`);
    await toggle(page).click();
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      for (const [name, where] of [["", page], ["-phone", phone]] as const) {
        await expect(heading(where)).toHaveText("The key looks wrong on a phone", { timeout: 15_000 });
        await expect(talk(where)).not.toContainText("With a picture");
        const sent = talk(where).locator(".thread-body > .pictures img");
        const wide = (img: Locator) => expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(100);
        await wide(sent);
        // Each has the shape of its picture, also when nobody has said how large it is.
        await expect.poll(async () => { const { width, height } = (await sent.boundingBox())!; return width / height; }).toBeLessThan(0.8);
        await steps(where).filter({ hasText: "Looked at out/page.png" }).click();
        await wide(talk(where).locator(".step-body img"));
        await steps(where).filter({ hasText: "compare" }).click();
        await expect(talk(where).getByText("Two of 812 parts differ.")).toBeVisible();
        await expect(talk(where).locator(".step-body img")).toHaveCount(3);
        await expectTidy(where, `pictures of an agent${name}`);
        await look(where, `their-pictures${name}`);
        await talk(where).locator(".step-body .picture button").first().click();
        await expect(where.getByRole("dialog", { name: "page.png" })).toBeVisible();
        await look(where, `their-picture-whole${name}`);
        await where.keyboard.press("Escape");
        await expect(where.getByRole("dialog", { name: "page.png" })).toBeHidden();
      }
      // Nobody gets one without having signed in.
      const at = await phone.evaluate(async (id) => (await window.electron.ipcRenderer.invoke("terminal.said", { sessionId: id })) as { key: string; said: { place?: number }[] }, await firstSession(page));
      const address = `${url}/api/picture?${new URLSearchParams({ sessionId: await firstSession(page), at: `said/${at.key}/${at.said.find(({ place }) => place !== undefined)!.place}/0` })}`;
      expect((await fetch(address)).status).toBe(401);
    });
  });

  test("the box says how full the context is and what that means, and has it shortened", async ({ browser }) => {
    agents.turns({ "Look around": [{ ends: "There is a lot.", holds: 148_200 }], "/compact": [{ ends: "Shorter now.", holds: 21_000 }] });
    await open();
    await start(page);
    await run(page, "Look around");
    const number = (where: Page) => where.getByTestId("their-context");
    const sheet = (where: Page) => where.getByTestId("context-sheet");
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expect(number(phone)).toHaveText("Claude Code148K", { timeout: 15_000 });
      await look(phone, "context-phone");
      await number(phone).tap();
      await expect(sheet(phone)).toContainText("148,200 tokens, read again for every answer.");
      await expectTidy(phone, "how full the context is");
      await look(phone, "context-sheet-phone");
      await sheet(phone).getByRole("button", { name: /Shorten it now/ }).tap();
      await expect(sheet(phone)).toBeHidden();
      await expect(number(phone)).toHaveText("Claude Code21K", { timeout: 15_000 });
    });

    // Codex says more: how much there is, and what the plan has left.
    await run(page, "/exit");
    // On Windows it goes without a word.
    await expectScreen(terminal(page)).toMatch(/\/exit\n─+\n.*shortcuts\n[^]*[❯>]\s*$/);
    await run(page, "codex");
    await expectScreen(terminal(page), 15_000).toMatch(/OpenAI Codex[^]*^❯ ?$/m);
    await run(page, "Look around");
    await toggle(page).click();
    await expect(number(page)).toHaveText("96K");
    await number(page).click();
    await expect(sheet(page)).toContainText("37%");
    await expect(sheet(page)).toContainText("96K of 258K tokens");
    await expect(sheet(page).locator("dl > div")).toHaveText([/^5 hours34% used, resets (tomorrow )?at/, /^This week41% used, resets/]);
    // The seconds that it has worked come and go in its row for a moment.
    await expect(async () => {
      for (let i = 0; i < 6; i++) await expect(page.locator(".session-row")).toHaveText("home", { timeout: 1 }).then(() => page.waitForTimeout(500));
    }).toPass({ timeout: 40_000 });
    await expectTidy(page, "how much of the plan Codex has used");
    await look(page, "context-sheet-codex");
  });

  test("a phone changes the size of the terminal only while it shows it", async ({ browser }) => {
    await open();
    await start(page);
    await run(page, "What is in this folder?");
    const atHome = agents.sizes.at(-1)!;
    const before = agents.sizes.length;
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      const id = await firstSession(page);
      const size = (where: Page) => where.evaluate((id) => window.__tronScroll!(id)!.cols, id);
      await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 15_000 });
      await box(phone).fill("Fix the total in the cart");
      await key(phone).tap();
      const choices = phone.getByTestId("agent-choices");
      await expect(choices).toContainText("Do you want to proceed?", { timeout: 15_000 });
      expect(agents.sizes.slice(before)).toEqual([]);
      expect(`${await size(phone)}`).toBe(atHome.split("x")[0]);

      // Somebody makes the window at the computer smaller. The phone reads the question as it is drawn then.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 640));
      await expect.poll(() => agents.sizes.length).toBeGreaterThan(before);
      await expect.poll(async () => `${await size(phone)}`).toBe(agents.sizes.at(-1)!.split("x")[0]);
      const smaller = agents.sizes.at(-1)!;
      expect(smaller).not.toBe(atHome);
      await expect(choices.getByRole("button").first()).toHaveAttribute("data-counts");
      await choices.getByRole("button").first().tap();
      await expect(talk(phone).locator(".answer table td").last()).toHaveText("10.00");
      expect(agents.sizes.at(-1)).toBe(smaller);

      await toggle(phone).tap();
      await expect.poll(() => Number(agents.sizes.at(-1)!.split("x")[0])).toBeLessThan(60);
      await expect.poll(async () => `${await size(phone)}`).toBe(agents.sizes.at(-1)!.split("x")[0]);
      await expect(phone.locator(".shell-screen:not([data-waiting])").locator("visible=true").first()).toBeVisible();
      await toggle(phone).tap();
      await expect.poll(() => agents.sizes.at(-1)).toBe(smaller);
      await expect.poll(async () => `${await size(phone)}`).toBe(smaller.split("x")[0]);
    });
  });

  test("the box knows the commands of the agent and the files of the project, on a phone and at the computer", async ({ browser }) => {
    const shop = path.join(agents.home, "shop");
    fs.mkdirSync(path.join(shop, "src/components"), { recursive: true });
    for (const name of ["src/cart.ts", "src/components/CartTotal.tsx", "README.md"]) fs.writeFileSync(path.join(shop, name), "x\n");
    agents.knows("ship", "Commits, pushes and opens a pull request, and looks after it until it is merged", "[level] [pr]");
    agents.knows("shop-prices", "Checks every price of the shop against the list of the supplier", undefined, shop);
    agents.turns({ ...TURNS, "/ship quick": [{ ends: "It is on its way." }], "Look at @src/components/CartTotal.tsx first": [{ ends: "It adds up twice." }] });
    await open();
    await expectScreen(terminal(page), 15_000).toMatch(/\S/);
    await run(page, `cd "${shop}"`);
    await start(page);
    await run(page, "What is in this folder?");
    const list = (where: Page) => where.getByTestId("suggestions");
    const rows = (where: Page) => list(where).getByRole("option");
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 15_000 });
      await phone.getByTestId("box-add").locator("visible=true").tap();
      await look(phone, "agent-add-phone");
      await phone.getByRole("menuitem", { name: "A command of Claude Code" }).tap();
      await expect(box(phone)).toHaveValue("/");
      await expect(box(phone)).toBeFocused();
      await expect(rows(phone).filter({ hasText: "/shop-prices" })).toBeVisible();
      await expect(rows(phone).filter({ hasText: "/compact" })).toHaveCount(1);
      await look(phone, "agent-commands-phone");
      await expectTidy(phone, "the commands of an agent on a phone");
      // The sign alone sends nothing, and a name that has only begun is ended first.
      await key(phone).tap();
      await phone.keyboard.type("shi");
      await expect(key(phone)).toHaveText("Use");
      await key(phone).tap();
      await expect(box(phone)).toHaveValue("/ship ");
      await expect(key(phone)).toHaveText("Send");
      await expectScreen(terminal(page)).not.toContain("/ship");
      for (let i = 0; i < 4; i++) await phone.keyboard.press("Backspace");
      await expect(box(phone)).toHaveValue("/s");
      await phone.keyboard.type("h");
      await expect(rows(phone)).toHaveCount(2);
      await rows(phone).filter({ hasText: "Commits, pushes" }).tap();
      await expect(box(phone)).toHaveValue("/ship ");
      await expect(list(phone)).toHaveCount(0);
      await phone.keyboard.type("quick");
      await key(phone).tap();
      await expect(heading(phone)).toHaveText("/ship quick");
      await expect(talk(phone).locator(".answer").last()).toContainText("It is on its way.");

      await box(phone).tap();
      await phone.keyboard.type("Look at  first");
      for (let i = 0; i < 6; i++) await phone.keyboard.press("ArrowLeft");
      await phone.keyboard.type("@total");
      await expect(rows(phone)).toHaveText([/^CartTotal\.tsxsrc\/components\/$/]);
      await look(phone, "agent-files-phone");
      await rows(phone).first().tap();
      await expect(box(phone)).toHaveValue("Look at @src/components/CartTotal.tsx first");
      await key(phone).tap();
      await expect(talk(phone).locator(".answer").last()).toContainText("It adds up twice.");

      // What it has used last stands first now, and the answer to one of its own comes in the terminal.
      await box(phone).tap();
      await phone.keyboard.type("/");
      await expect(rows(phone).first()).toContainText("/ship");
      await phone.keyboard.type("model");
      await key(phone).tap();
      await expect(phone.locator('[data-sheet="thread"]').locator("visible=true")).toHaveAttribute("inert");

      // Whoever puts the phone away right after the press has sent it all the same.
      await toggle(phone).tap();
      await box(phone).fill("And the last thing");
      await key(phone).tap();
      // On a slow line of the tests it still lies in this process.
      await phone.waitForTimeout(Number(process.env.TRON_TEST_NET ?? 0));
      await phone.close();
      await expectScreen(terminal(page)).toContain("I looked into this: And the last thing");
    });
    // At the computer it is the same, with the keys.
    await page.getByTestId("call-box").click();
    await box(page).pressSequentially("/pric");
    await expect(rows(page)).toHaveCount(1);
    await look(page, "agent-commands");
    await expectTidy(page, "the commands of an agent");
    await box(page).press("Tab");
    await expect(box(page)).toHaveValue("/shop-prices ");
    await box(page).fill("");
    await box(page).pressSequentially("And @cart");
    await expect(rows(page).first()).toHaveText("cart.tssrc/");
    await box(page).press("ArrowDown");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("And @src/cart.ts ");
    await box(page).fill("");
    await run(page, "/exit");
    await expectScreen(terminal(page)).toMatch(/[❯>]\s*$/);

    // Tron's own agent takes the path alone. In a command the sign means nothing.
    await box(page).fill("");
    await box(page).pressSequentially("Why does @tot");
    await rows(page).filter({ hasText: "CartTotal.tsx" }).click();
    await expect(box(page)).toHaveValue("Why does src/components/CartTotal.tsx ");
    await expect(box(page)).toBeFocused();
    await box(page).fill("");
    await box(page).pressSequentially("npm install @car");
    await page.waitForTimeout(400);
    await expect(list(page)).toHaveCount(0);
  });

  test("what Codex says can be read as well", async () => {
    await open();
    await start(page, "codex");
    await run(page, "What is in this folder?");
    await toggle(page).click();
    await expect(who(page)).toHaveText("Codex");
    await expect(heading(page)).toHaveText("What is in this folder?");
    await expect(steps(page)).toHaveText([/^Ran\sls/]);
    await run(page, "And in the one above?");
    await expect(heading(page)).toHaveText("And in the one above?");
    await expect(talk(page).locator(".answer").last()).toContainText("I looked into this: And in the one above?");
  });

  test("the sheet shows whoever was asked last, and the other one is a press away", async () => {
    const model = await startModel(["some-model"], () => JSON.stringify({ tool: "final_answer", content: "It lists the folder." }));
    try {
      await open({ ai: { provider: "openai-compat", model: "some-model", baseUrl: model.address }, providerConfigs: { "openai-compat": { model: "some-model", baseUrl: model.address } } });
      await start(page);
      await run(page, "What is in this folder?");
      await toggle(page).click();
      await expect(who(page)).toHaveText("Claude Code");
      await expect(heading(page)).toHaveText("What is in this folder?");
      await page.getByTestId("call-box").click();
      await page.locator(sel.keyMenu).locator("visible=true").click();
      await page.locator(sel.keyOption("agent")).click();
      await box(page).fill("What does ls do?");
      await box(page).press("Enter");
      await expect(who(page)).toHaveText("Tron");
      await expect(talk(page).locator(".answer")).toHaveText(/It lists the folder/);
      await who(page).click();
      await page.getByRole("menuitemradio", { name: "Claude Code" }).or(page.getByRole("menuitemcheckbox", { name: "Claude Code" })).or(page.getByRole("menuitem", { name: "Claude Code" })).first().click();
      await expect(heading(page)).toHaveText("What is in this folder?");
      await run(page, "And in the one above?");
      await expect(who(page)).toHaveText("Claude Code");
      await expect(heading(page)).toHaveText("And in the one above?");
    } finally {
      model.stop();
    }
  });
});

test("a server of its own reads it as well", async ({ browser }) => {
  const server = await TestServer.start();
  try {
    const agents = new Agents(server.home);
    agents.turns(TURNS);
    await server.stop();
    await server.start(agents.env);
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
    await page.goto(await server.invite("?skip-setup=true"));
    await expect(page.locator(sel.tabBar)).toBeVisible({ timeout: 15_000 });
    await start(page);
    await run(page, "Fix the total in the cart");
    await toggle(page).click();
    await expect(heading(page)).toHaveText("Fix the total in the cart");
    await expect(steps(page).last()).toHaveText("Run npm testWaiting for you", { timeout: 15_000 });
    await page.context().close();
  } finally {
    await server.end();
  }
});
