import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect, launchTron, quitTron, VERSION } from "../fixtures/app";
import { Agents } from "../helpers/agents";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { expectScreen, firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { removeFolder, runsNode } from "../helpers/shell";
import { slowDown } from "../helpers/slow";

/** A phone on a slow connection: what it shows until everything is there, how often it has to ask, and how much goes over the line. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(400), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));
const terminal = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const heading = (page: Page) => page.locator(sel.conversation).locator("visible=true").locator(".thread-head h3").last();
const box = (page: Page) => page.locator(sel.boxText).locator("visible=true");
async function run(page: Page, line: string) {
  await terminal(page).click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

let profile: string;
let agents: Agents;
let app: ElectronApplication;
let page: Page;
test.beforeEach(async () => {
  profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  agents = new Agents(path.join(profile, "home"));
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({ configured: true, tutorialCompleted: true, desktopNotifications: false, webServer: { enabled: false }, lastVersion: VERSION, theme: "dark", viewMode: "terminal" }));
  app = await launchTron(profile, agents.env);
  page = await app.firstWindow();
  await expectScreen(terminal(page), 15_000).toMatch(/\S/);
});
test.afterEach(async () => {
  await quitTron(app);
  removeFolder(profile);
});
async function start() {
  await run(page, "claude");
  await expectScreen(terminal(page), 15_000).toMatch(/^❯ ?$/m);
}

test("words that come late open by themselves, and until then the terminal keeps its size", async ({ browser }) => {
  await start();
  await run(page, "What is in this folder?");
  const sizes = agents.sizes.length;
  await servingFromApp(page, async (url, ipc) => {
    const { code } = await ipc<{ code: string }>("devices.code");
    const phone = await (await browser.newContext(PHONE)).newPage();
    await slowDown(phone);
    const waiting: (() => void)[] = [];
    let isLate = true;
    await phone.routeWebSocket(/./, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => (isLate && String(message).includes('"said":[') ? void waiting.push(() => socket.send(message)) : socket.send(message)));
    });
    await phone.goto(`${url}/#${code}`);
    const reading = phone.locator(".shell").getByText("Reading the conversation…");
    await expect(reading).toBeVisible({ timeout: 15_000 });
    await expect(phone.locator(sel.box).locator("visible=true")).toContainText("What you type goes to Claude Code");
    // Whoever touches the box meanwhile does not bring up the terminal.
    await box(phone).tap();
    await phone.waitForTimeout(6_000);
    await look(phone, "words-late");
    await expect(reading).toBeVisible();
    isLate = false;
    waiting.forEach((send) => send());
    await expect(heading(phone)).toHaveText("What is in this folder?");
    expect(agents.sizes.length).toBe(sizes);
  });
});

test("a look just before the agent has begun does not hide what it says", async ({ browser }) => {
  const id = await firstSession(page);
  await servingFromApp(page, async (url, ipc) => {
    await ipc("terminal.said", { sessionId: id });
    await start();
    await run(page, "What is in this folder?");
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 15_000 });
  });
});

test("a phone that was here before has the words after a few ways there and back", async ({ browser }) => {
  const WAY = 1_000;
  await start();
  await run(page, "What is in this folder?");
  await servingFromApp(page, async (url, ipc) => {
    const phone = await signedInBrowser(browser, url, ipc, PHONE);
    await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 15_000 });
    await slowDown(phone, { roundTrip: WAY });
    await phone.addInitScript(() => {
      const Plain = window.WebSocket;
      const times = ((window as unknown as { __times: Record<string, number> }).__times = {} as Record<string, number>);
      window.WebSocket = class extends Plain {
        constructor(...given: ConstructorParameters<typeof WebSocket>) {
          super(...given);
          times.calls ??= performance.now();
        }
      };
      const look = () => (document.querySelector(".thread-head h3")?.textContent?.startsWith("What is") ? (times.shows = performance.now()) : requestAnimationFrame(look));
      look();
    });
    await phone.reload();
    await expect(heading(phone)).toHaveText("What is in this folder?", { timeout: 30_000 });
    const { calls, shows } = await phone.evaluate(() => (window as unknown as { __times: Record<string, number> }).__times);
    // Its first contact, its key against what every page asks first, and the session with its words. It was twice as many.
    expect((shows - calls) / WAY).toBeLessThan(5);
  });
});

for (const [what, isLoaded] of [["when its connection breaks", false], ["when it is loaded again", true]] as const) {
  test(`a phone that has not heard that its code was right is in all the same, ${what}`, async ({ browser }) => {
    await servingFromApp(page, async (url, ipc) => {
      const { code } = await ipc<{ code: string }>("devices.code");
      const phone = await (await browser.newContext(PHONE)).newPage();
      let lost = 0;
      await phone.routeWebSocket(/./, (socket) => {
        const server = socket.connectToServer();
        socket.onMessage((message) => server.send(message));
        server.onMessage((message) => {
          if (lost || !String(message).startsWith('{"type":"mode"')) return socket.send(message);
          lost++;
          if (!isLoaded) void socket.close();
        });
      });
      await phone.goto(`${url}/?skip-setup=true#${code}`);
      await expect.poll(() => lost, { timeout: 15_000 }).toBe(1);
      if (isLoaded) await phone.reload();
      await expectScreen(terminal(phone), 20_000).toMatch(/\S/);
      expect(await ipc<object[]>("devices.list")).toHaveLength(1);
      expect(await phone.evaluate(() => sessionStorage.getItem("tron_coming"))).toBeNull();
    });
  });
}

test("a new session is there with the press, and what is typed waits for its shell", async ({ browser }) => {
  await run(page, "echo the-first-$((6*7))");
  await servingFromApp(page, async (url, ipc) => {
    const laptop = await signedInBrowser(browser, url, ipc, { viewport: { width: 1100, height: 700 } });
    await expectScreen(terminal(laptop), 15_000).toContain("the-first-42");
    await slowDown(laptop, { roundTrip: 3_000 });
    await laptop.reload();
    await expectScreen(terminal(laptop), 40_000).toContain("the-first-42");
    const rows = laptop.locator(".session-row");
    await laptop.getByTestId("tab-create").click();
    await expect(rows).toHaveCount(2, { timeout: 1_500 });
    await expect(rows.last()).toHaveAttribute("data-here");
    await laptop.keyboard.type("echo the-second-$((6*7))\n");
    await expectScreen(terminal(laptop), 20_000).toContain("the-second-42");
    await expect(page.locator(".session-row")).toHaveCount(2);
    await expectScreen(terminal(page)).not.toContain("second");
    await expect(rows.last()).toHaveAttribute("data-here");
  });
});

/** The connection is gone for three seconds when the phone asks for this for the nth time, and nobody has answered. A new one gets some answers before it asks. */
async function breaksAt(phone: Page, channel: string, after = 0) {
  let left = Infinity;
  let back = 0;
  await phone.routeWebSocket(/./, (socket) => {
    if (Date.now() < back) return void socket.close();
    const server = socket.connectToServer();
    const pass = (send: (message: string | Buffer) => void, about: string) => (message: string | Buffer) => {
      if (!String(message).includes(about) || --left) return send(message);
      setTimeout(() => {
        back = Date.now() + 3_000;
        void server.close();
        void socket.close();
      }, after);
    };
    socket.onMessage(pass((message) => server.send(message), `"channel":"${channel}"`));
    server.onMessage(pass((message) => socket.send(message), `"id":"early:${channel}"`));
  });
  return { at: (nth: number) => (left = nth), isDone: () => left < 1 };
}

test("a phone that loses its connection the first time shows what is open on the computer, and begins nothing there", async ({ browser }) => {
  await run(page, "echo already-$((40+2))");
  await expectScreen(terminal(page)).toContain("already-42");
  await servingFromApp(page, async (url, ipc) => {
    const { code } = await ipc<{ code: string }>("devices.code");
    const phone = await (await browser.newContext(PHONE)).newPage();
    const line = await breaksAt(phone, "app.sessions");
    line.at(1);
    await phone.goto(`${url}/#${code}`);
    await expect(phone.getByText("The connection broke off. Trying again.")).toBeVisible();
    await look(phone, "first-without-line");
    await expectScreen(terminal(phone), 20_000).toContain("already-42");
    expect(line.isDone()).toBe(true);
    await expect(page.locator(".session-row")).toHaveCount(1);
    await expect(phone.locator(sel.box).locator("visible=true").getByTestId("pane-state")).toHaveCount(0, { timeout: 15_000 });
  });
});

test("a page that loses its connection while it loads keeps what it had open", async ({ browser }) => {
  await page.locator(sel.tabCreate).first().click();
  await expect(page.locator(".session-row")).toHaveCount(2);
  await servingFromApp(page, async (url, ipc) => {
    const { code } = await ipc<{ code: string }>("devices.code");
    const phone = await (await browser.newContext(PHONE)).newPage();
    const line = await breaksAt(phone, "app.open", 700);
    await phone.goto(`${url}/#${code}`);
    const own = phone.locator(".session-row:not([data-elsewhere])");
    await phone.locator(".session-row[data-elsewhere] .session-open").first().tap();
    await expect(own).toHaveCount(2);
    await phone.waitForTimeout(1_000);
    // The first session is answered, the second one is not.
    line.at(2);
    await phone.reload();
    await expectScreen(terminal(phone), 20_000).toMatch(/\S/);
    expect(line.isDone()).toBe(true);
    await phone.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    await expect(own).toHaveCount(2);
    for (const row of await own.locator(".session-open").all()) {
      await row.tap();
      await expect(phone.locator(sel.box).locator("visible=true").getByTestId("pane-state")).toHaveCount(0, { timeout: 15_000 });
      await expectScreen(terminal(phone), 15_000).toMatch(/\S/);
      await phone.getByRole("button", { name: "Sessions", exact: true }).first().tap();
    }
  });
});

test("a connection that breaks while a session is made leaves one, and not two", async ({ browser }) => {
  await servingFromApp(page, async (url, ipc) => {
    const { code } = await ipc<{ code: string }>("devices.code");
    const laptop = await (await browser.newContext({ viewport: { width: 1100, height: 700 } })).newPage();
    let made = "";
    let isBroken = false;
    await laptop.routeWebSocket(/./, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        const { channel, id } = JSON.parse(String(message));
        if (channel === "terminal.create") made ||= id;
        server.send(message);
      });
      server.onMessage((message) => {
        if (isBroken || !made || JSON.parse(String(message)).id !== made) return socket.send(message);
        isBroken = true;
        void socket.close();
      });
    });
    await laptop.goto(`${url}/?skip-setup=true#${code}`);
    await expectScreen(terminal(laptop), 15_000).toMatch(/\S/);
    await laptop.getByTestId("tab-create").click();
    await expect.poll(() => isBroken, { timeout: 15_000 }).toBe(true);
    await expectScreen(terminal(laptop), 20_000).toMatch(/\S/);
    await run(laptop, "echo the-second-$((6*7))");
    await expectScreen(terminal(laptop)).toContain("the-second-42");
    await expect(page.locator(".session-row")).toHaveCount(2);
    await expect(laptop.locator(".session-row")).toHaveCount(2);
  });
});

test("hardly anything goes over the line while an agent works", async ({ browser }) => {
  const programs = path.join(profile, "programs");
  await run(page, runsNode(programs, 'for (let i = 1; i <= 1400; i++) console.log(`line ${i} of a long build: compiled module ${i} in ${i} ms without a warning`)'));
  await expectScreen(terminal(page), 15_000).toContain("line 1400");
  await servingFromApp(page, async (url, ipc) => {
    let bytes = 0;
    const real = new URL(url);
    const line = net.createServer((phone) => {
      const tron = net.connect(Number(real.port), real.hostname);
      for (const [from, to] of [[phone, tron], [tron, phone]]) {
        from.on("data", (data: Buffer) => ((bytes += data.length), to.write(data)));
        from.on("close", () => to.destroy()).on("error", () => {});
      }
    });
    await new Promise<void>((done) => line.listen(0, "127.0.0.1", done));
    try {
      const phone = await signedInBrowser(browser, `http://127.0.0.1:${(line.address() as net.AddressInfo).port}`, ipc, PHONE);
      await expectScreen(terminal(phone), 15_000).toContain("line 1400");
      // The real one draws its last line again ten times a second.
      await run(page, runsNode(programs, 'let n = 0; setInterval(() => process.stdout.write(`\\r\\x1b[2K\\x1b[38;5;174m* Cogitating... \\x1b[39m(${Math.floor(++n / 10)}s, ${n * 7} tokens, esc to interrupt)`), 100)'));
      await expectScreen(terminal(phone), 15_000).toContain("Cogitating");
      // While nobody does anything the page fetches the rest of itself, once. On a slow computer that takes a while.
      await expect(async () => {
        bytes = 0;
        await phone.waitForTimeout(2_000);
        expect(bytes).toBeLessThan(5_600);
      }).toPass({ timeout: 40_000 });
      bytes = 0;
      await phone.waitForTimeout(10_000);
      // Ten megabytes an hour would be 28 KB. It was 470 KB.
      expect(bytes).toBeGreaterThan(200);
      expect(bytes).toBeLessThan(28_000);
    } finally {
      line.close();
    }
  });
});
