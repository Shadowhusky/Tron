import type { Page } from "@playwright/test";
import { expectEvenGaps } from "./gaps";
import { expectRoomForNames } from "./names";
import { expectPressable } from "./press";
import { expectInSight } from "./sight";

/** What a person sees as tidy: the same room on every side, nothing cut off, nothing on top of something else, also with long names, and buttons that stay under the mouse. */
export async function expectTidy(page: Page, screen: string) {
  await expectEvenGaps(page, screen);
  await expectInSight(page, screen);
  await expectRoomForNames(page, screen);
  await expectPressable(page, screen);
}
