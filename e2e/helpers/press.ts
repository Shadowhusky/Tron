import { expect, type Page } from "@playwright/test";

const BUTTONS = "button, a[href], [role=button], [role=option], [role=tab], [role^=menuitem]";

/** Expects that every button still lies under the mouse while it is held, wherever it did before. */
export async function expectPressable(page: Page, screen: string) {
  // What the app itself has moved at that moment is not lost again.
  const lost = (await holdAll(page)).length ? await holdAll(page) : [];
  expect.soft(lost, screen).toEqual([]);
}

/** Holds down every button at once, and tells which of them slip away. */
async function holdAll(page: Page): Promise<string[]> {
  const before = await page.evaluateHandle(readButtons, BUTTONS);
  const browser = await page.context().newCDPSession(page);
  try {
    await browser.send("DOM.enable");
    await browser.send("CSS.enable");
    const { root } = await browser.send("DOM.getDocument", { depth: 0 });
    const { nodeIds } = await browser.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: BUTTONS });
    // A button may have gone by now.
    await Promise.all(nodeIds.map((nodeId) => browser.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["active"] }).catch(() => {})));
    return await before.evaluate(({ places, still }, buttons) => {
      const found = new Map<Element, string>();
      // Its neighbours are held too and may reach over it by a hair, and what lies between two pixels may go either way.
      const isAt = (el: Element, x: number, y: number) =>
        [[0, 0], [0, 1.5], [0, -1.5], [1.5, 0], [-1.5, 0]].some(([right, down]) =>
          document.elementsFromPoint(x + right, y + down).some((at) => at.closest(buttons) === el));
      for (const { el, x, y } of places) {
        if (!el.isConnected || found.has(el) || isAt(el, x, y)) continue;
        const box = el.getBoundingClientRect();
        const at = `${Math.round(x - box.left)}, ${Math.round(y - box.top)} of ${Math.round(box.width)} × ${Math.round(box.height)}`;
        found.set(el, `${el.tagName.toLowerCase()}.${el.className} (${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40)}) slips away at ${at}`);
      }
      still.remove();
      return [...found.values()];
    }, BUTTONS);
  } finally {
    // Lets go of all of them.
    await browser.detach();
  }
}

/** Every place where a button can be pressed: all over the page, and just inside the edges of each. */
function readButtons(buttons: string) {
  const still = document.head.appendChild(document.createElement("style"));
  still.textContent = "*, ::before, ::after { transition: none !important; }";
  const places: { el: Element; x: number; y: number }[] = [];
  const look = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest(buttons);
    if (el) places.push({ el, x, y });
  };
  // No row is lower than the steps of this grid.
  for (let y = 8; y < innerHeight; y += 16) for (let x = 8; x < innerWidth; x += 16) look(x, y);
  for (const el of document.querySelectorAll(buttons)) {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const [x, y] = [(left + right) / 2, (top + bottom) / 2];
    look(left + 1, y);
    look(right - 1, y);
    look(x, top + 1);
    look(x, bottom - 1);
  }
  return { places, still };
}
