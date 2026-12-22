import type { Page } from "@playwright/test";
import { expectEvenGaps } from "./gaps";
import { expectInSight } from "./sight";

/** What a person sees as tidy: the same room on every side, nothing cut off and nothing on top of something else. */
export async function expectTidy(page: Page, screen: string) {
  await expectEvenGaps(page, screen);
  await expectInSight(page, screen);
}
