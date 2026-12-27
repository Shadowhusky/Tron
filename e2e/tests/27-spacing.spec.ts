import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectTidy } from "../helpers/tidy";
import { keyOf } from "../helpers/keys";
import { submit } from "../helpers/agent";
import { startModel } from "../helpers/model";
import { pastePictures } from "../helpers/pictures";
import { goTo, makeProject } from "../helpers/project";
import { expectScreen, firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { Client, freePort, TestServer } from "../helpers/server";
import { closeSettings, openProvider, openSettings, useServer } from "../helpers/settings";
import { asks, count, runsAs, runsNode, show } from "../helpers/shell";
import { runsIn, typeInTerminal } from "../helpers/terminal";

// What a person sees as tidy: nothing too close to an edge, as much room on one side as on the other, nothing cut off
// and nothing on top of something else. Every screen that can be opened belongs in here.

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const resize = (app: ElectronApplication, width: number, height: number) =>
  app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
const send = (page: Page, event: string, detail?: object) => page.evaluate(([event, detail]) => void window.dispatchEvent(new CustomEvent(event as string, { detail })), [event, detail]);
const agent = async (page: Page, state: object) => {
  const id = await firstSession(page);
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ([id, state]) => (window as any).__agentStore.updateState(id, { ...(state as object), ...("pendingCommand" in (state as object) && { permissionResolve: () => {} }) }),
    [id, state],
  );
};

const asked = (output: string) => ({ step: "separator", output });
const ran = (command: string, output: string) => ({ step: "executed", output: `${command}\n---\n${output}`, payload: { tool: "execute_command", command } });
const THREAD = [
  asked("Why is the cart total wrong?"),
  ran("npm test", "Exit code 1:\n1 failed, 12 passed\n  expected 955, got 954"),
  { step: "plan", output: "", payload: { todos: [{ content: "Read how the total is made", status: "completed" }, { content: "Round once, at the end", status: "in_progress" }] } },
  { step: "executed", output: "Edited file: src/cart.ts (1 replacements)", payload: { tool: "edit_file", path: "src/cart.ts", search: "Math.round(sum)", replace: "sum" } },
  { step: "done", output: "It was rounded **twice**.\n\n```ts\nreturn Math.round(sum - sum * cart.discount)\n```\n\n| Case | Before | After |\n| --- | --- | --- |\n| 15 % off | 954 | 955 |\n\n- `src/cart.ts` changed\n- All 13 tests pass" },
];
const THOUGHT =
  "**Looking at the layout**\n\nThe package file says how the project is built, and that is where I begin.\n\n**Deciding on a fix**\n\nAn early return is enough here, since nothing else in this function depends on what follows after the check for an empty cart.";
const QUESTIONS = {
  "a command": { pendingCommand: "npm run deploy -- --region eu-west-1", pendingKind: "command" },
  "a risky command": { pendingCommand: "rm -rf ./build && git push --force origin main", pendingKind: "command" },
  "a long command": { pendingCommand: Array.from({ length: 14 }, (_, i) => `echo "step ${i}" >> deploy.log`).join("\n"), pendingKind: "command" },
  "a file": { pendingCommand: "Write file: src/components/checkout/summary/CartSummary.tsx", pendingKind: "file" },
  "a tool": { pendingCommand: JSON.stringify({ server: "notes", tool: "create_note", args: { text: "Off by one cent when a coupon is used.", labels: ["bug", "cart"] } }), pendingKind: "use" },
};

test("the box and the conversation", async ({ page, electronApp }, info) => {
  test.setTimeout(120_000);
  const model = await startModel(["qwen3-coder"]);
  await useServer(page, model.address, "qwen3-coder");
  model.stop();
  const text = page.locator(sel.boxText);
  for (const [width, height] of [[1280, 720], [820, 560]]) {
    await resize(electronApp, width, height);
    const at = (what: string) => `${what} at ${width}x${height}`;
    await expectTidy(page, at("the first screen"));
    for (const typed of ["git status", "why is the build slow on this machine and what can I do about it?", "one\ntwo\nthree"]) {
      await text.fill(typed);
      await expectTidy(page, at(`the box with “${typed}”`));
    }
    await text.fill("");
    // What was offered for a text goes with the text.
    // While it runs there are no suggestions, so its prompt has to be back. Each round prints another word.
    await text.fill(`sleep 0; echo kingfisher-${width}`);
    await page.keyboard.press("Enter");
    await expectScreen(page.locator(".xterm-screen").first()).toMatch(new RegExp(`^kingfisher-${width}\\s*$[^]*[❯%$#>]\\s*$`, "m"));
    await text.click();
    await page.keyboard.type("sle");
    await expect(page.locator(".composer-ghost")).toHaveText(`ep 0; echo kingfisher-${width}`);
    await expectTidy(page, at("the box with a suggestion"));
    for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
    await expect(text).toHaveValue("");
    await expect(page.locator(".composer-ghost")).toHaveCount(0);
    await expectTidy(page, at("the box after deleting"));
    for (const opens of [sel.keyMenu, sel.modelSelector, '[data-testid="box-add"]']) {
      await page.locator(opens).click();
      await expectTidy(page, at(`the menu of ${opens}`));
      await page.keyboard.press("Escape");
    }
    await agent(page, { agentThread: THREAD, isOverlayVisible: true, isAgentRunning: false, pendingCommand: null });
    await expectTidy(page, at("the conversation"));
    for (const [name, question] of Object.entries(QUESTIONS)) {
      await agent(page, { isAgentRunning: true, ...question });
      await expect(page.locator(sel.approval)).toBeVisible();
      await expectTidy(page, at(`the question about ${name}`));
    }
    await agent(page, { agentThread: [], isAgentRunning: false, pendingCommand: null, isOverlayVisible: false });

    for (const question of ["Password: ", "Your name: "]) {
      // In the moment a program ends, PowerShell takes a Return for the letter m.
      await expectScreen(page.locator(".xterm-screen").first()).toMatch(/[❯%$#>]\s*$/);
      await typeInTerminal(page, asks(info.outputDir, question, "\r"));
      await expect(page.locator(sel.box)).toContainText("What you type goes to node");
      await expectTidy(page, at(`a program that asks “${question}”`));
      const field = page.locator(`${sel.box} :is(input[type=password], textarea)`);
      await field.click();
      await field.fill("kestrel");
      await expect(page.locator(sel.key)).toHaveText("Send");
      await expectTidy(page, at(`the answer to “${question}”`));
      await page.keyboard.press("Enter");
      await expect(page.locator(sel.key)).toHaveText("");
    }
  }
});

test("pictures, thoughts, a program without the box, notices and links", async ({ page, electronApp }, info) => {
  test.setTimeout(150_000);
  const model = await startModel(["only-reads"], () => ({ refuse: "image input is not supported" }));
  await useServer(page, model.address, "only-reads");
  const project = makeProject();
  for (const file of ["web/pages/index.ts", "web/server/index.ts"]) project.write(file, "x\n");
  await goTo(page, project.top);
  const box = page.locator(sel.box).first();
  const text = page.locator(sel.boxText).first();
  const screen = page.locator(".xterm-screen:visible").first();
  await text.click();
  await pastePictures(page, [[800, 600]]);
  await expect(box.locator(".picture")).toHaveCount(1);
  await expect((await submit(page, "Look at this")).locator('.step[data-kind="ending"]')).toContainText("can’t look at", { timeout: 20_000 });
  await expectTidy(page, "a model that cannot see");
  await agent(page, { agentThread: [], isAgentRunning: false, isOverlayVisible: false });
  // The way of asking that was chosen for this one is taken back.
  await text.press("Escape");
  for (const [width, height] of [[1280, 720], [820, 560]]) {
    await resize(electronApp, width, height);
    const at = (what: string) => `${what} at ${width}x${height}`;
    await text.click();
    await pastePictures(page, [[1200, 800], [300, 900], [1600, 300]]);
    await expect(box.locator(".picture")).toHaveCount(3);
    await expect(page.getByTestId("box-note")).toBeVisible();
    await expectTidy(page, at("pictures for a model that cannot see"));
    await box.locator(".picture button").first().click();
    await expect(page.locator(".picture-whole")).toBeVisible();
    await expectTidy(page, at("a picture in full size"));
    await page.keyboard.press("Escape");
    await expect(page.locator(".picture-whole")).toHaveCount(0);
    for (let left = 3; left > 0; left--) {
      await box.locator(".picture").first().hover();
      await box.getByRole("button", { name: /^Remove/ }).first().click();
      await expect(box.locator(".picture")).toHaveCount(left - 1);
    }

    await agent(page, { agentThread: [asked("Why does it fail?"), { step: "thinking", output: THOUGHT }], isAgentRunning: true, isOverlayVisible: true });
    const live = page.locator('.step[data-state="running"]');
    await expect(live.locator(".step-subtitle:not(.ghost)")).toContainText("An early return");
    await expectTidy(page, at("a thought, one sentence at a time"));
    await live.locator("button").first().click();
    await expect(live.locator(".step-thought")).toBeVisible();
    await expectTidy(page, at("a thought that was opened"));
    await live.locator("button").first().click();
    await agent(page, { agentThread: [], isAgentRunning: false, isOverlayVisible: false });

    fs.mkdirSync(info.outputDir, { recursive: true });
    const line = `index.ts:1: something ${width}`;
    fs.writeFileSync(path.join(info.outputDir, "several.txt"), `${line}\nand that was all ${width}\n`);
    await typeInTerminal(page, show(`"${path.join(info.outputDir, "several.txt")}"`));
    await expectScreen(screen).toMatch(new RegExp(`^and that was all ${width}[^]*[❯%$#>]\\s*$`, "m"));
    // The console of Windows still draws after it was resized.
    await expect(async () => {
      const rows = (await page.evaluate((id) => window.__tronScreen!(id), await firstSession(page))).split("\n");
      const { height: high } = (await screen.boundingBox())!;
      await screen.click({ position: { x: 20, y: ((rows.findLastIndex((row) => row.startsWith(line)) + 0.5) * high) / rows.length } });
      await expect(page.getByRole("menu", { name: "Which file" })).toBeVisible({ timeout: 2000 });
    }).toPass();
    await expectTidy(page, at("a choice of files"));
    await page.keyboard.press("Escape");

    await typeInTerminal(page, runsAs(info.outputDir, "claude", 'process.stdout.write("\\x1b[?1049h\\x1b[Hsays> "); process.stdin.setRawMode(true).on("data", (key) => String(key) === "q" && (process.stdout.write("\\x1b[?1049l"), process.exit()));'));
    await expectScreen(screen).toContain("says>");
    await expect(box).toBeHidden();
    await expectTidy(page, at("a program that has the place of the box"));
    await page.getByTestId("call-box").click();
    await expect(box).toBeVisible();
    await expectTidy(page, at("the box over a program"));
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
    await page.keyboard.type("q");
    await expect(box).toBeVisible();
  }
  model.stop();

  await resize(electronApp, 1280, 720);
  // A question that somebody has seen gets no notice.
  await typeInTerminal(page, runsNode(info.outputDir, 'setTimeout(() => process.stdout.write("Password: "), 3000); process.stdin.resume();'));
  await page.keyboard.press(keyOf("newTab"));
  await expect(page.locator(".notice")).toContainText("node asks for a password");
  await expectTidy(page, "a notice in the sidebar");
  await project.clean();
});

test("connecting a machine", async ({ page, electronApp }) => {
  await resize(electronApp, 1280, 720);
  await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).electron.ipcRenderer.invoke("ssh.profiles.write", [
      { id: "a", name: "studio", host: "127.0.0.1", port: 9, username: "dev", authMethod: "password", savedPassword: "x" },
      { id: "b", name: "shop-production", host: "127.0.0.1", port: 9, username: "deploy", authMethod: "key", privateKeyPath: "~/.ssh/id_ed25519" },
    ]),
  );
  await page.locator(sel.connectMachine).click();
  const rows = page.locator(".connect-row");
  await expect(rows).toHaveCount(2);
  await expectTidy(page, "the list of machines");
  for (const row of [rows.first(), rows.last()]) {
    await row.hover();
    await expectTidy(page, "a machine under the pointer");
    await row.getByRole("button", { name: /^Options for/ }).click();
    await expectTidy(page, "the options of a machine");
    await page.getByRole("button", { name: "More options" }).click();
    await expectTidy(page, "a machine with fewer options");
    await page.keyboard.press("Escape");
  }
  await page.locator(sel.remoteAddress).fill("http://127.0.0.1:9");
  await expectTidy(page, "a machine that was typed");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Could not reach Tron there.")).toBeVisible();
  await expectTidy(page, "a machine that did not answer");
});

test("the settings", async ({ page, electronApp }) => {
  test.setTimeout(90_000);
  await resize(electronApp, 1280, 720);
  await openSettings(page);
  const pages = await page.locator('[data-testid^="settings-nav-"]').evaluateAll((buttons) => buttons.map((b) => b.getAttribute("data-testid")!));
  for (const id of pages) {
    await page.locator(`[data-testid="${id}"]`).click();
    await expectTidy(page, id);
  }
  await page.locator(sel.settingsNav("models")).click();
  for (const provider of ["ollama", "anthropic", "openai-compat"]) {
    await openProvider(page, provider);
    await expectTidy(page, `the provider ${provider}`);
  }
  await page.locator(sel.settingsNav("tools")).click();
  await page.getByRole("button", { name: "Add a tool" }).click();
  await expectTidy(page, "adding a tool");
});

test("the settings in a window of any width", async ({ page, electronApp }) => {
  test.setTimeout(300_000);
  await resize(electronApp, 1280, 760);
  const model = await startModel(["qwen3-coder"]);
  await useServer(page, model.address, "qwen3-coder");
  await openSettings(page);
  const pages = await page.locator('[data-testid^="settings-nav-"]').evaluateAll((buttons) => buttons.map((b) => b.getAttribute("data-testid")!));
  for (const width of [1600, 1000, 760, 640, 520, 400]) {
    await resize(electronApp, width, 760);
    await page.waitForTimeout(300);
    for (const id of pages) {
      // In a narrow window the list of pages is a page of its own.
      const up = page.locator(".settings-up");
      if (await up.isVisible()) await up.click();
      await page.locator(`[data-testid="${id}"]`).locator("visible=true").first().click();
      const at = `${id} in a window of ${width}`;
      await expectTidy(page, at);
      if (id !== "settings-nav-models") continue;
      const change = page.locator(sel.provider("openai-compat")).getByRole("button", { name: "Change address" });
      await change.click();
      await expect(page.getByTestId("provider-reset")).toBeVisible();
      await expectTidy(page, `${at}, changing the address`);
      await page.getByTestId("provider-reset").click();
      await expect(page.getByTestId("provider-reset")).toBeHidden();
    }
  }
  model.stop();
});

test("sessions, menus and dialogs", async ({ page, electronApp }) => {
  test.setTimeout(90_000);
  await resize(electronApp, 1280, 720);
  await page.keyboard.press(keyOf("newTab"));
  await expect(page.locator(sel.session)).toHaveCount(2);
  await expectTidy(page, "two sessions");
  await page.locator(sel.session).last().dblclick();
  await page.keyboard.type("/opt/hostedtoolcache/node/22.24.1/x64/bin/node");
  await page.keyboard.press("Enter");
  await expectTidy(page, "a session with a long name");
  await page.locator(sel.session).first().click({ button: "right" });
  await expectTidy(page, "the menu of a session");
  await page.keyboard.press("Escape");
  await page.locator(".xterm-screen:visible").first().click({ button: "right" });
  await expectTidy(page, "the menu of a pane");
  await page.keyboard.press("Escape");
  await send(page, "tron:openCommandPalette");
  await expectTidy(page, "the search");
  await page.keyboard.type("nothing is called like this");
  await expectTidy(page, "a search without results");
  await page.keyboard.press("Escape");
  await page.keyboard.press(keyOf("overview"));
  await expectTidy(page, "every session at once");
  await page.keyboard.press("Escape");
  await send(page, "tron:toast", { message: "Files over 25 MB are left out." });
  await expectTidy(page, "a short message");

  await typeInTerminal(page, count(1, 200));
  const screen = page.locator(".xterm-screen:visible").first();
  await expectScreen(screen).toMatch(/^200$/m);
  await screen.hover();
  await page.mouse.wheel(0, -900);
  await expect(page.locator(".pane-command")).toBeVisible();
  await expectTidy(page, "reading back");
  await screen.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Copy what it printed" })).toBeVisible();
  await expectTidy(page, "the menu of a command");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Go to the newest line" }).click();

  await page.locator(".xterm-screen:visible").first().click();
  await page.keyboard.type("sleep 30");
  await page.keyboard.press("Enter");
  const id = (await page.locator("[data-pane-session]").locator("visible=true").first().getAttribute("data-pane-session"))!;
  await expect.poll(() => runsIn(page, id, "sleep")).toBe(true);
  // The page hears of it a little later than the process of the shells.
  await page.waitForTimeout(500);
  await page.keyboard.press(keyOf("closeTab"));
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectTidy(page, "the question before closing");
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText("Bring back")).toBeVisible();
  await expectTidy(page, "the notice after closing");
  for (const split of ["splitHorizontal", "splitVertical"] as const) {
    await page.keyboard.press(keyOf(split));
    await expectTidy(page, `the panes after ${split}`);
  }
});

test("panes as narrow as they can get", async ({ page, electronApp }) => {
  const model = await startModel(["qwen3-coder"]);
  await useServer(page, model.address, "qwen3-coder");
  model.stop();
  await resize(electronApp, 1280, 720);
  for (let panes = 2; panes <= 7; panes++) {
    await page.keyboard.press(keyOf("splitHorizontal"));
    await expect(page.locator(".workspace-tab[data-active] [data-pane-session]")).toHaveCount(panes);
    if (panes === 3 || panes === 5) continue;
    await expectTidy(page, `${panes} panes side by side`);
    await page.keyboard.type("npm run build -- --watch");
    await expectTidy(page, `${panes} panes with a command`);
    if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/narrow-${panes}.png` });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Backspace");
    await agent(page, { isAgentRunning: true, ...QUESTIONS["a command"] });
    await expect(page.locator(sel.approval)).toBeVisible();
    await expectTidy(page, `${panes} panes and a question`);
    if (process.env.LOOK_OUT) await page.screenshot({ path: `${process.env.LOOK_OUT}/narrow-${panes}-asks.png` });
    await agent(page, { isAgentRunning: false, pendingCommand: null });
  }
});

test("setup and the tour", async ({ page, electronApp }) => {
  await resize(electronApp, 1280, 720);
  await send(page, "tron:setup");
  await expect(page.locator(sel.onboardingWizard)).toBeVisible();
  await expectTidy(page, "choosing a look");
  await page.locator(sel.onboardingNext).click();
  await expect(page.locator(sel.setupStep("model"))).toHaveAttribute("data-state", "open");
  await expectTidy(page, "choosing a model");
  await page.keyboard.press("Escape");
  await send(page, "tron:tutorial");
  await expect(page.locator(sel.tour)).toBeVisible();
  for (let step = 1; step <= 3; step++) {
    await expectTidy(page, `step ${step} of the tour`);
    await page.locator(sel.tourNext).click();
  }
});

test("changes and copies", async ({ page, electronApp }) => {
  const project = makeProject();
  try {
    await resize(electronApp, 1280, 720);
    project.write("src/cart.ts", fs.readFileSync(path.join(project.top, "src/cart.ts"), "utf8").replace("let sum = 0", "let sum = 1"));
    fs.rmSync(path.join(project.top, "old.txt"));
    await goTo(page, project.top);
    await page.getByTestId("change-count").click();
    await expect(page.getByTestId("changes")).toBeVisible();
    await expectTidy(page, "the changes");
    await page.getByTestId("changes-scope").click();
    await expectTidy(page, "what is compared");
    await page.keyboard.press("Escape");
    // Enough for a scrollbar, and a name that has no room.
    project.write("src/features/checkout/OrderSummaryWithVeryLongNameAndDiscounts.test.tsx", "export const price = 1;\n".repeat(80));
    for (const isOpen of ["false", "true"]) {
      await page.getByTestId("change-count").click();
      await expect(page.getByTestId("change-count")).toHaveAttribute("aria-pressed", isOpen);
    }
    await expect(page.getByTestId("changes").getByText("nts.test.tsx")).toBeVisible({ timeout: 15_000 });
    await expectTidy(page, "many changes");
    const lines = page.getByTestId("changes").locator(".change-line");
    await lines.nth(2).click();
    await lines.nth(4).click({ modifiers: ["Shift"] });
    await expectTidy(page, "lines that are marked");
    await page.keyboard.press("Escape");
    await page.getByTestId("pane-branch").click();
    await expectTidy(page, "the menu of the branch");
  } finally {
    project.clean();
  }
});

test("the terminals of the app in a browser", async ({ page, browser }) => {
  await page.getByTestId("tab-create").click();
  await servingFromApp(page, async (url, ipc) => {
    const elsewhere = await signedInBrowser(browser, url, ipc, { viewport: { width: 1280, height: 720 } });
    const row = elsewhere.locator(".session-row[data-elsewhere]");
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expectTidy(elsewhere, "a terminal of the app in the sidebar");
    await row.locator(".session-open").click();
    await expect(row).toHaveCount(0);
    await expectTidy(elsewhere, "a terminal of the app, open");
  });
});

test("signing in, and the devices", async ({ page, electronApp, browser }) => {
  test.setTimeout(120_000);
  await resize(electronApp, 1280, 720);
  const port = await freePort();
  // What the page still had to save from its start may go over this.
  await expect(async () => {
    await page.evaluate(
      async (webServer) => {
        const ipc = window.electron.ipcRenderer;
        await ipc.writeConfig({ ...(await ipc.readConfig()), webServer });
      },
      { enabled: false, port, expose: false },
    );
    await page.reload();
    await expect(page.locator(sel.tabBar)).toBeVisible();
    expect(await page.evaluate(() => window.electron.ipcRenderer.readConfig())).toMatchObject({ webServer: { port } });
  }).toPass();
  await openSettings(page, "remote-access");
  const on = page.getByTestId("toggle-webServer");
  await on.click();
  await expect(page.getByText("No device can use this computer yet.")).toBeVisible({ timeout: 15_000 });
  await page.mouse.move(0, 0);
  await expectTidy(page, "remote access, on");
  await page.getByTestId("add-device-open").click();
  await expect(page.getByRole("dialog")).toContainText("Other devices can’t reach this computer yet");
  await expectTidy(page, "letting other devices find this computer");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await on.click();
  await closeSettings(page);

  const server = await TestServer.start();
  let phone: Client | undefined;
  try {
    const signedIn = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await signedIn.goto(await server.invite("?skip-setup=true"));
    await openSettings(signedIn, "remote-access");
    await expect(signedIn.getByTestId("device")).toHaveCount(1);
    await expectTidy(signedIn, "the devices");
    await signedIn.getByTestId("add-device-open").click();
    const shown = signedIn.getByTestId("add-device-code");
    await expect(shown).toHaveText(/^[A-Z0-9]{4} [A-Z0-9]{4}$/);
    await expectTidy(signedIn, "adding a device");
    const next = (await shown.innerText()).replace(" ", "");
    // The server does not wait long for somebody to say who they are.
    phone = new Client(server.url);
    expect(await phone.signIn({ code: next, page: "main", visit: "phone", device: { name: "Phone", kind: "phone" } })).toMatchObject({ type: "mode" });
    await expect(signedIn.getByRole("dialog")).toContainText("Phone can use this computer now");
    await expectTidy(signedIn, "a device that was added");
    await signedIn.close();

    // A code is waiting, so a wrong one is wrong and not run out.
    await server.pair();
    await page.locator(sel.connectMachine).click();
    await page.locator(sel.remoteAddress).fill(server.url);
    await page.keyboard.press("Enter");
    const field = page.locator(sel.connectPage).getByLabel("Code", { exact: true });
    await expect(field).toBeVisible();
    await expectTidy(page, "a machine that asks for a code");
    await field.pressSequentially("AAAAAAAA");
    await expect(page.locator(sel.connectPage)).toContainText("That is not the code.");
    await expectTidy(page, "a wrong code for a machine");

    // Just after that wrong code the door waits a moment, then says the same.
    const front = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await front.goto(server.url);
    const code = front.getByTestId("sign-in-code");
    await expect(code).toBeFocused();
    await expectTidy(front, "the front door");
    await code.pressSequentially("AAAAAAAA");
    await expect(front.getByRole("alert")).toHaveText("That is not the code.", { timeout: 15_000 });
    await expectTidy(front, "a wrong code at the front door");
    await front.close();
  } finally {
    phone?.close();
    await server.end();
  }
});
