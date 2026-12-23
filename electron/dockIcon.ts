import { app, nativeImage } from "electron";
import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { pictureInDock, type DockPicture } from "./dockPicture";

function read(file: string): DockPicture | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

/**
 * The Dock takes a picture of every app in it and keeps that over updates and restarts, until macOS is updated.
 * As long as its picture is older than the icon, Tron shows the icon itself while it runs.
 */
export async function refreshDockIcon() {
  if (!app.isPackaged || !app.dock) return;
  const inProfile = (name: string) => path.join(app.getPath("userData"), name);
  try {
    const icon = createHash("sha1").update(fs.readFileSync(path.join(process.resourcesPath, "icon.icns"))).digest("hex");
    const noted = read(inProfile("dock.json"));
    const picture = pictureInDock(noted, { icon, macos: process.getSystemVersion() }, !fs.existsSync(inProfile("tron.config.json")));
    if (picture !== noted) fs.writeFileSync(inProfile("dock.json"), JSON.stringify(picture));
    if (picture.icon === icon) return;
    app.dock.setIcon(await nativeImage.createThumbnailFromPath(path.resolve(process.resourcesPath, "../.."), { width: 512, height: 512 }));
  } catch (error) {
    console.error("[Tron] The Dock keeps the icon it has:", error);
  }
}
