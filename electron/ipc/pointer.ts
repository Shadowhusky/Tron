import { ipcMain } from "electron";
import inPage from "../../shared/inPage.cjs";

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Lets somebody point at a place in the page that a pane shows. Such a page is a frame of the window, and has the name of its pane. */
export function registerPointerHandlers() {
  ipcMain.handle("page.point", ({ sender }, { pane, ...wish }: { pane: string; does: string }) => {
    const { frames } = sender.mainFrame;
    // A page can give its frame another name.
    const frame = frames.find(({ name }) => name === pane) ?? (frames.length === 1 ? frames[0] : null);
    if (!frame) throw new Error("The page is not there any more.");
    return frame.executeJavaScript(`(${inPage})(${JSON.stringify(wish)})`);
  });

  ipcMain.handle("page.picture", async ({ sender }, { x, y, width, height }: Area) => {
    const size = sender.getZoomFactor();
    const picture = await sender.capturePage({ x: Math.round(x * size), y: Math.round(y * size), width: Math.round(width * size), height: Math.round(height * size) });
    return picture.isEmpty() ? null : picture.toPNG();
  });
}
