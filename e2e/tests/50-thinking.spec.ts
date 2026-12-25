import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { isAgentRequest, startModel, type Answer } from "../helpers/model";
import { useServer } from "../helpers/settings";

const FIRST = "**Looking at the layout**\n\nThe package file says how the project is built. That is where I begin. ".padEnd(10) + "Then I look at the folder with the sources, since the error names a file in there. ".repeat(4);
const LAST = "**Deciding on a fix**\n\nAn early return is enough here. ".concat("Nothing else has to change for that. ".repeat(12));

let model: Awaited<ReturnType<typeof startModel>>;
const NAME = "thinks-aloud";
/** A model that answers so, in turn. */
const startAnswers = async (answers: Answer[]) => {
  let turn = 0;
  model = await startModel([NAME], (asked) => (isAgentRequest(asked) || asked.includes("You have no tools") ? answers[Math.min(turn++, answers.length - 1)] : "Thinking"));
  return model.address;
};
test.afterEach(() => model.stop());

/** Writes down what the live row says on every frame, and whether anything that stood there was built anew. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen: { label: string; sentence: string; faint: number }[] = [];
    const rows = new Set<Element>();
    const tick = () => {
      const row = document.querySelector('.step[data-state="running"]');
      if (row) {
        rows.add(row);
        const label = row.querySelector(".step-label")!;
        seen.push({ label: label.textContent!, sentence: row.querySelector(".step-subtitle")?.textContent ?? "", faint: Number(getComputedStyle(label).opacity) });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    Object.assign(window, { __watched: () => ({ seen, rows: rows.size }) });
  });
const watched = (page: Page) => page.evaluate(() => (window as unknown as { __watched: () => { seen: { label: string; sentence: string; faint: number }[]; rows: number } }).__watched());

test("thinking shows its headline and whole sentences, long enough to read, and becomes the step in place", async ({ page }) => {
  await useServer(page, await startAnswers([
    { think: FIRST, say: JSON.stringify({ tool: "list_dir", path: "/" }) },
    { think: LAST, say: JSON.stringify({ tool: "final_answer", content: "Return early." }) },
  ]), NAME);
  await watch(page);
  const conversation = await submit(page, "Why does it fail?");
  await expect(conversation.locator(".answer")).toContainText("Return early.", { timeout: 30_000 });
  const { seen, rows } = await watched(page);
  const labels = [...new Set(seen.map(({ label }) => label))];
  expect(labels).toEqual(expect.arrayContaining(["Thinking", "Looking at the layout", "Deciding on a fix"]));
  // No marks, and never a new sentence before the last one could be read.
  const sentences = seen.map(({ sentence }) => sentence).filter(Boolean);
  expect(sentences.join(" ")).not.toContain("**");
  const whole = sentences.filter((text) => text.endsWith("."));
  const shown = whole.filter((text, i) => text !== whole[i - 1]);
  expect(shown.length).toBeGreaterThan(1);
  expect(shown.length).toBeLessThan(8);
  // One row for each step and one for the thought before the answer.
  expect(rows).toBeLessThan(4);

  const thought = conversation.locator(".step", { hasText: /^Thought/ });
  await expect(thought).toContainText(/Thought (for [\d.]+ s|about it)/);
  await thought.locator("button").click();
  await expect(thought.locator(".step-thought")).toContainText("An early return is enough here.");
  await expect(thought.locator(".step-thought strong")).toHaveText("Deciding on a fix");
  await thought.locator("button").first().click();
  await expect(thought.locator(".step-thought")).toHaveCount(0);
});

test("whoever opens a thought while it grows reads along, also the next one", async ({ page }) => {
  await useServer(page, await startAnswers([
    { think: FIRST.repeat(3), say: JSON.stringify({ tool: "list_dir", path: "/" }) },
    { think: LAST.repeat(3), say: JSON.stringify({ tool: "final_answer", content: "Return early." }) },
  ]), NAME);
  const conversation = await submit(page, "Why does it fail?");
  const live = conversation.locator('.step[data-state="running"]');
  await expect(live).toContainText("Looking at the layout");
  await live.locator("button").click();
  await expect(live.locator(".step-thought")).toContainText("The package file says how the project is built.");
  await expect(live.locator(".step-subtitle")).toHaveCount(0);
  // The next one opens by itself, and the finished step closes.
  await expect(live.locator(".step-thought")).toContainText("An early return is enough here.", { timeout: 20_000 });
  await expect(conversation.locator(".step-thought")).toHaveCount(1);
  await expect(conversation.locator(".answer")).toContainText("Return early.", { timeout: 30_000 });
  await expect(conversation.locator(".step-thought")).toHaveCount(0);
});

test("an answer without tools shows what the model thinks as well", async ({ page }) => {
  await useServer(page, await startAnswers([{ think: LAST, say: "It is enough to **return early**." }]), NAME);
  const conversation = await submit(page, "What would you do?", "ask");
  await expect(conversation.locator('.step[data-state="running"] .step-subtitle:not(.ghost)')).toContainText("An early return is enough here.");
  await expect(conversation.locator(".answer")).toContainText("It is enough to return early.");
  await expect(conversation.locator(".step", { hasText: /^Thought/ })).toHaveCount(1);
});
