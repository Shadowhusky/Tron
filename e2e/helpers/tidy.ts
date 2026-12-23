import type { Page } from "@playwright/test";
import { expectEvenGaps } from "./gaps";
import { expectPressable } from "./press";
import { expectInSight } from "./sight";

/** What a person sees as tidy: the same room on every side, nothing cut off, nothing on top of something else, and buttons that stay under the mouse. */
export async function expectTidy(page: Page, screen: string) {
  await expectEvenGaps(page, screen);
  await expectInSight(page, screen);
  await expectPressable(page, screen);
}
