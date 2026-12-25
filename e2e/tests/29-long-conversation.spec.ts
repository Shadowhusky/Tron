import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/app";
import { firstSession } from "../helpers/screen";

const REQUESTS = 60;

/** Loads a long conversation, scrolls up by so many pixels, and says how far one heading moved on any frame until all of it was there. */
const load = async (page: Page, up: number, heading: string) =>
  page.evaluate(
    ([id, up, heading, requests]) =>
      new Promise<{ moved: number; first: number; frames: number }>((done) => {
        const thread = Array.from({ length: requests as number }, (_, i) => [
          { step: "separator", output: `Request ${i + 1}` },
          { step: "executed", output: `npm test\n---\n${"a line of output\n".repeat(5 + (i % 7))}`, payload: { tool: "execute_command", command: "npm test" } },
          { step: "done", output: `The answer to request ${i + 1}, in **${(i % 5) + 1}** parts.\n\n${"- one more part\n".repeat((i % 5) + 1)}` },
        ]).flat();
        const parts = () => document.querySelectorAll(".thread-part").length;
        const find = () => [...document.querySelectorAll(".thread-head")].find((el) => el.textContent?.trim() === heading);
        // A window that nobody sees draws rarely, so frames would not tell what came first.
        let first = 0;
        const watch = new MutationObserver(() => find() && ((first = parts()), watch.disconnect()));
        watch.observe(document.body, { childList: true, subtree: true });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).__agentStore.updateState(id, { agentThread: thread, isOverlayVisible: true });
        let start: number | undefined;
        let moved = 0;
        let frames = 0;
        const look = () => {
          const el = find();
          if (el) {
            if (start === undefined) {
              if (up) document.querySelector(".thread-scroll")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -(up as number), bubbles: true }));
              document.querySelector(".thread-scroll")!.scrollTop -= up as number;
              start = el.parentElement!.getBoundingClientRect().top;
            }
            moved = Math.max(moved, Math.abs(el.parentElement!.getBoundingClientRect().top - start));
            frames++;
          }
          if (parts() < (requests as number) || frames < 10) afterPaint();
          else done({ moved, first, frames });
        };
        // What a person sees is where things are once a frame is finished.
        const afterPaint = () => requestAnimationFrame(() => setTimeout(look));
        afterPaint();
      }),
    [await firstSession(page), up, heading, REQUESTS],
  );

test("a long conversation shows its end at once, and the rest is added above without moving anything", async ({ page }) => {
  const end = await load(page, 0, `Request ${REQUESTS}`);
  expect(end.first).toBeLessThan(REQUESTS / 2);
  expect(end.moved).toBeLessThan(1);
  await expect(page.getByRole("heading", { name: `Request ${REQUESTS}` })).toBeInViewport();
  await page.locator(".thread-scroll").evaluate((el) => { el.scrollTop = 0; });
  await expect(page.getByRole("heading", { name: "Request 1", exact: true })).toBeInViewport();
});

test("somebody who reads further up is not moved either", async ({ page }) => {
  const reading = await load(page, 300, `Request ${REQUESTS - 1}`);
  expect(reading.first).toBeLessThan(REQUESTS / 2);
  expect(reading.moved).toBeLessThan(2);
});
