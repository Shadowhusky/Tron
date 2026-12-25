import type { Page } from "@playwright/test";
import { test, expect, VERSION } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel } from "../helpers/model";
import { keepQuiet, mayPress, pressEverything, startAfresh, TAKES_MS, type Screens } from "../helpers/presses";
import { goTo, makeProject } from "../helpers/project";
import { firstSession } from "../helpers/screen";
import { sel } from "../helpers/selectors";

const ANSWER = "It is in [the docs](https://example.org/cart) and in `src/cart.ts`.\n\n```sh\nnpm test\n```\n\n- One\n- Two";
const STEPS: [string, object | null][] = [
  ["Explain it.", { tool: "final_answer", content: ANSWER }],
  ["Look around.", { tool: "execute_command", command: "ls -la" }],
  ["Clean up.", { tool: "execute_command", command: "rm -rf build" }],
  ["Which one?", { tool: "ask_question", question: "The cart or the checkout?" }],
  ["Take your time.", null],
];

let project: ReturnType<typeof makeProject>;
const asked = async (page: Page, prompt: string) => (await submit(page, prompt), await expect(page.locator(sel.approval)).toBeVisible(), await page.waitForTimeout(600));
const find = async (page: Page, place: string) =>
  page.evaluate(([sessionId, place]) => void window.dispatchEvent(new CustomEvent("tron:find", { detail: { sessionId, place, query: "e" } })), [await firstSession(page), place]);

const SCREENS: Screens = {
  "an answer": async (page) => (await submit(page, "Explain it."), await expect(page.locator(".answer")).toContainText("Two")),
  "a question about a command": (page) => asked(page, "Look around."),
  "a question about a risky one": (page) => asked(page, "Clean up."),
  "a question of the agent": async (page) => (await submit(page, "Which one?"), await expect(page.locator(sel.conversation)).toContainText("The cart or the checkout?")),
  "what waits": async (page) => {
    await submit(page, "Take your time.");
    for (const text of ["And then this.", "And this as well."]) {
      await page.locator(sel.boxText).fill(text);
      await page.locator(sel.boxText).press("Enter");
    }
    await expect(page.locator(sel.queued)).toHaveCount(2);
  },
  "the changes": async (page) => {
    await goTo(page, project.top);
    project.write("notes.md", "Prices are in cents.\n");
    project.write("src/new.ts", "export const one = 1\n");
    // As after a moment in an editor.
    await page.evaluate(() => void window.dispatchEvent(new Event("focus")));
    await page.getByTestId("change-count").click();
    await expect(page.getByTestId("changes")).toContainText("notes.md");
  },
  "a search in the terminal": async (page) => find(page, "terminal"),
  "a search in the conversation": async (page) => (await submit(page, "Explain it."), await expect(page.locator(".answer")).toContainText("Two"), await find(page, "thread")),
};

test("every press in a conversation leads somewhere", async ({ page, electronApp }) => {
  test.skip(!mayPress);
  test.setTimeout(TAKES_MS);
  const model = await startModel(["some-model", "another-model"], (asked) => {
    if (!isAgentRequest(asked)) return "Orchard";
    const step = STEPS.find(([prompt]) => asked.includes(prompt))?.[1];
    return step ? JSON.stringify(step) : new Promise<undefined>(() => {});
  });
  const did = await keepQuiet(electronApp);
  project = makeProject();
  const again = async () => {
    project.clean();
    project = makeProject();
    await startAfresh(page, VERSION, model.address);
  };
  try {
    expect(await pressEverything(page, SCREENS, { again, did })).toEqual([]);
  } finally {
    project.clean();
    model.stop();
  }
});
