import type { Page } from "@playwright/test";
import { sel } from "./selectors";

/** Pastes pictures made in the page, the way a screenshot arrives from the clipboard. */
export const pastePictures = (page: Page, sizes: [number, number][], text = "", into: string = sel.boxText) =>
  page.locator(into).locator("visible=true").first().evaluate(
    async (field, [sizes, text]) => {
      const data = new DataTransfer();
      for (const [width, height] of sizes) {
        const canvas = new OffscreenCanvas(width, height);
        const brush = canvas.getContext("2d")!;
        brush.fillStyle = "#fff";
        brush.fillRect(0, 0, width, height);
        brush.fillStyle = "#c00";
        brush.fillRect(width / 4, height / 4, width / 2, height / 2);
        data.items.add(new File([await canvas.convertToBlob()], "image.png", { type: "image/png" }));
      }
      if (text) data.setData("text/plain", text);
      field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [sizes, text] as const,
  );
