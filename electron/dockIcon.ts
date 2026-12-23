import { app, nativeImage } from "electron";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * The Dock keeps the picture an app had when it first saw it, over updates too, until somebody logs in again.
 * A Tron that was installed since the computer started hands it the right one, as the system itself draws it.
 */
export async function refreshDockIcon() {
  if (!app.isPackaged || !app.dock) return;
  const bundle = path.resolve(process.resourcesPath, "../..");
  try {
    if (fs.statSync(bundle).ctimeMs < Date.now() - os.uptime() * 1000) return;
    app.dock.setIcon(await nativeImage.createThumbnailFromPath(bundle, { width: 512, height: 512 }));
  } catch (error) {
    console.error("[Tron] The Dock keeps the icon it has:", error);
  }
}
