import type { Browser } from "@playwright/test";

export interface Screen {
  width: number;
  height: number;
  /** What the system keeps free at the bottom, for its line there. */
  strip?: number;
}

/** A page on a phone: touched, with the strip at the bottom, and with a keyboard that can come up over it. */
export async function openPhone(browser: Browser, { width, height, strip = 0 }: Screen) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const insets = { bottom: strip, bottomMax: strip };
  await (await context.newCDPSession(page)).send("Emulation.setSafeAreaInsetsOverride", { insets });
  await page.addInitScript(() => {
    const real = window.visualViewport!;
    const view = new EventTarget();
    let covered = 0;
    for (const name of ["width", "height", "offsetTop", "offsetLeft", "pageTop", "pageLeft", "scale"] as const) {
      Object.defineProperty(view, name, { get: () => real[name] - (name === "height" ? covered : 0) });
    }
    real.addEventListener("resize", () => view.dispatchEvent(new Event("resize")));
    Object.defineProperty(window, "visualViewport", { value: view });
    Object.assign(window, {
      __keyboard: (height: number) => {
        covered = height;
        view.dispatchEvent(new Event("resize"));
      },
    });
  });
  return {
    page,
    context,
    /** Brings up a keyboard that covers so much, or takes it away with 0. */
    keyboard: (height: number) => page.evaluate((height) => (window as unknown as { __keyboard: (height: number) => void }).__keyboard(height), height),
  };
}
