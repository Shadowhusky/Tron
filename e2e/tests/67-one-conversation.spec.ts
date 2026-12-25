import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { servingFromApp, signedInBrowser } from "../helpers/appServer";
import { isAgentRequest, startModel } from "../helpers/model";
import { pastePictures } from "../helpers/pictures";
import { expectScreen } from "../helpers/screen";
import { sel } from "../helpers/selectors";
import { goTo, makeProject } from "../helpers/project";
import { useServer as asksServer } from "../helpers/settings";

/** A session has one conversation with Tron's agent. The app keeps it, and every device that shows the session is in it. */

test.use({ launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM } });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const shell = (page: Page) => page.locator(".workspace-tab[data-active] .xterm-screen:visible").first();
const thread = (page: Page) => page.locator(".workspace-tab[data-active] [data-sheet='thread']");
const question = (page: Page) => page.locator(sel.approval).locator("visible=true");
const look = async (page: Page, name: string) => void (process.env.LOOK_OUT && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.LOOK_OUT}/${name}.png` })));

type Step = object | ((asked: string) => object | Promise<object>);
/** Does one step after the other, and remembers what it was asked. */
async function agentThat(page: Page, ...steps: Step[]) {
  const heard: string[] = [];
  const model = await startModel(["far-model", "near-model"], async (asked) => {
    if (!isAgentRequest(asked)) return "Orchard";
    heard.push(asked);
    const step = steps.shift() ?? { tool: "final_answer", content: "Nothing left to do." };
    return JSON.stringify(typeof step === "function" ? await step(asked) : step);
  });
  await asksServer(page, model.address, "far-model");
  return { heard, stop: () => model.stop() };
}

test("the agent asks at the computer, and the phone answers", async ({ page, browser }) => {
  const agent = await agentThat(page, { tool: "execute_command", command: "echo picked-$((6*7))" }, { tool: "final_answer", content: "The pears are picked." });
  try {
    await servingFromApp(page, async (url, ipc) => {
      await expectScreen(shell(page)).toMatch(/\S/);
      await submit(page, "Pick the pears.");
      await expect(question(page)).toContainText("Run this command?");

      // Whoever comes with the phone finds the question, and everything before it.
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expect(question(phone)).toContainText("echo picked-", { timeout: 15_000 });
      await look(phone, "one-question");
      // A press right after the question came up does not count, and the key has no colour yet.
      await expect(question(phone).locator(".key")).toHaveAttribute("data-strong");
      await question(phone).getByTestId("approval-allow").tap();
      await expect(question(page)).toHaveCount(0);
      await expect(thread(page)).toContainText("The pears are picked.", { timeout: 20_000 });
      expect(agent.heard.at(-1)).toContain("picked-42");
      for (const text of ["Pick the pears.", "Ran echo picked-", "The pears are picked."]) await expect(thread(phone)).toContainText(text);
      await look(phone, "one-answered");
    });
  } finally {
    agent.stop();
  }
});

test("what is asked on the phone runs in the app, goes on without the phone, and waits its turn there", async ({ page, browser }) => {
  let goOn = () => {};
  const held = new Promise<void>((done) => (goOn = done));
  const agent = await agentThat(
    page,
    async () => (await held, { tool: "final_answer", content: "The plums are in the basket." }),
    { tool: "final_answer", content: "The basket is in the cellar." },
  );
  try {
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expectScreen(shell(phone), 15_000).toMatch(/\S/);
      await expect(phone.locator(sel.box).locator("visible=true")).toContainText("far-model");
      const conversation = await submit(phone, "Collect the plums.");
      await expect(conversation).toContainText("Collect the plums.");
      await expect(thread(page)).toContainText("Collect the plums.");

      // The next one waits in one queue, whoever looks at it.
      const box = phone.locator(sel.box).locator("visible=true").locator(sel.boxText);
      await box.fill("Then carry the basket down.");
      await box.press("Enter");
      for (const where of [phone, page]) await expect(where.locator(sel.box).locator("visible=true")).toContainText("Then carry the basket down.");
      await look(phone, "one-queue");
      await phone.context().close();

      goOn();
      await expect(thread(page)).toContainText("The basket is in the cellar.", { timeout: 30_000 });
      const later = await signedInBrowser(browser, url, ipc, PHONE);
      await expectScreen(shell(later), 15_000).toMatch(/\S/);
      for (const text of ["Collect the plums.", "The plums are in the basket.", "Then carry the basket down.", "The basket is in the cellar."]) await expect(thread(later)).toContainText(text);
      await look(later, "one-later");
    });
  } finally {
    agent.stop();
  }
});

test("the page of the app is loaded again, and the phone goes on with it", async ({ page, browser }) => {
  const agent = await agentThat(page, { tool: "final_answer", content: "Ten quinces." }, { tool: "final_answer", content: "Eleven quinces." });
  try {
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expectScreen(shell(phone), 15_000).toMatch(/\S/);
      await expect(await submit(phone, "Count the quinces.")).toContainText("Ten quinces.", { timeout: 20_000 });
      await page.reload();
      await expect(thread(page)).toContainText("Ten quinces.", { timeout: 20_000 });
      await expectScreen(shell(phone), 15_000).toMatch(/\S/);
      await expect(await submit(phone, "Once more.")).toContainText("Eleven quinces.", { timeout: 20_000 });
      for (const where of [phone, page]) await expect(thread(where)).toContainText("Once more.");
    });
  } finally {
    agent.stop();
  }
});

test("what a request changed can be looked at and taken back on the phone", async ({ page, browser }) => {
  const project = makeProject({ "pears.txt": "conference\n" });
  const agent = await agentThat(page, { tool: "write_file", path: "pears.txt", content: "conference\nwilliams\n" }, { tool: "final_answer", content: "One more kind of pear." });
  try {
    await goTo(page, project.top);
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, { viewport: { width: 1100, height: 760 } });
      await expectScreen(shell(phone), 15_000).toMatch(/\S/);
      // The box completes the names of files that are there.
      const text = phone.locator(sel.box).locator("visible=true").locator(sel.boxText);
      await text.click();
      await text.pressSequentially("cat pe");
      await text.press("Tab");
      await expect(text).toHaveValue(/^cat pears\.txt ?$/);
      await text.fill("");
      const conversation = await submit(phone, "Add another pear.");
      const allow = question(phone).getByTestId("approval-allow");
      await expect(async () => {
        if (await allow.isVisible()) await allow.click();
        await expect(conversation).toContainText("One more kind of pear.", { timeout: 700 });
      }).toPass({ timeout: 30_000 });
      expect(project.read("pears.txt")).toContain("williams");
      await expect(phone.getByTestId("change-count")).toBeVisible();
      await look(phone, "one-changes");
      await conversation.getByRole("button", { name: "Undo" }).click();
      await expect.poll(() => project.read("pears.txt")).toBe("conference\n");
    });
  } finally {
    agent.stop();
    project.clean();
  }
});

test("pictures are on both, and what the phone sends along goes back to it when it stops", async ({ page, browser }) => {
  const agent = await agentThat(page, { tool: "final_answer", content: "A red square." }, () => new Promise<object>(() => {}));
  const box = (where: Page) => where.locator(sel.box).locator("visible=true");
  const widths = (where: Page) => thread(where).locator(".picture img").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).naturalWidth));
  try {
    await servingFromApp(page, async (url, ipc) => {
      await expectScreen(shell(page)).toMatch(/\S/);
      await box(page).locator(sel.boxText).click();
      await pastePictures(page, [[3000, 1500]]);
      await expect(box(page).locator(".picture")).toHaveCount(1);
      await submit(page, "What is in here?");
      await expect(thread(page)).toContainText("A red square.");

      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      const beside: string[] = [];
      phone.on("request", (request) => void (request.url().includes("/api/picture") && beside.push(request.method())));
      await expect.poll(() => widths(phone), { timeout: 15_000 }).toEqual([2048]);
      await look(phone, "one-picture");

      await pastePictures(phone, [[900, 600]]);
      await expect(box(phone).locator(".picture")).toHaveCount(1);
      await submit(phone, "And in this one?");
      await expect.poll(() => agent.heard.length).toBe(2);
      expect(agent.heard[1].match(/"image_url"/g)?.length).toBeGreaterThan(0);
      // The computer still has its own picture in full.
      await expect.poll(() => widths(page)).toEqual([3000, 900]);
      await expect.poll(() => widths(phone)).toEqual([2048, 900]);
      // Its own went there, and did not come back.
      expect(beside.filter((method) => method === "POST")).toHaveLength(1);
      expect(beside.filter((method) => method === "GET").length).toBeLessThan(2);

      await box(phone).getByTestId("key").tap();
      await expect(box(phone).locator(sel.boxText)).toHaveValue("And in this one?");
      await expect(box(phone).locator(".picture img")).toHaveCount(1);
      await expect(box(page).locator(".picture")).toHaveCount(0);
    });
  } finally {
    agent.stop();
  }
});

test("stopped on the phone, it stops in the app, and the words go back to the phone", async ({ page, browser }) => {
  const agent = await agentThat(page, () => new Promise<object>(() => {}));
  try {
    await servingFromApp(page, async (url, ipc) => {
      const phone = await signedInBrowser(browser, url, ipc, PHONE);
      await expectScreen(shell(phone), 15_000).toMatch(/\S/);
      await submit(phone, "Count every leaf.");
      await expect(thread(page)).toContainText("Count every leaf.");
      const box = phone.locator(sel.box).locator("visible=true");
      await box.getByTestId("key").tap();
      await expect(box.locator(sel.boxText)).toHaveValue("Count every leaf.");
      for (const where of [phone, page]) await expect(thread(where)).toContainText("Stopped");
      await expect(page.locator(sel.box).locator("visible=true").locator(sel.boxText)).toHaveValue("");

      // Another model, and a new start. Both have them.
      await box.getByTestId("model-selector").tap();
      await phone.getByRole("option", { name: /near-model/ }).tap();
      await expect(page.locator(sel.box).locator("visible=true")).toContainText("near-model");
      await box.locator(sel.boxText).fill("/clear");
      await box.locator(sel.boxText).press("Enter");
      for (const where of [phone, page]) await expect(thread(where)).not.toContainText("Count every leaf.");
    });
  } finally {
    agent.stop();
  }
});
