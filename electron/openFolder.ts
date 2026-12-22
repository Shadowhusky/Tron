import { app, ipcMain } from "electron";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

/** The folder at a place, or the one a file is in. Null when nothing is there. */
function folderAt(place: string, from: string): string | null {
  try {
    const full = place.startsWith("file:") ? fileURLToPath(place) : path.resolve(from, place);
    return fs.statSync(full).isDirectory() ? full : path.dirname(full);
  } catch {
    return null;
  }
}

/** What stands behind the program in a command line, without switches and without Tron itself. */
const placesIn = (argv: string[], from: string) =>
  argv.slice(1).filter((arg) => !arg.startsWith("-") && ![path.resolve(from, arg), path.dirname(path.resolve(from, arg))].includes(app.getAppPath()));

/**
 * Folders that the system hands to Tron: dropped on its icon in the Dock, `open -a Tron .`, or named when it starts.
 * The page takes them once its sessions are back. Call it before the app is ready, since the first may come earlier.
 */
export function watchFolders(announce: () => void) {
  const waiting: string[] = [];
  const add = (places: string[], from: string) => {
    const folders = places.flatMap((place) => folderAt(place, from) ?? []);
    waiting.push(...folders);
    if (folders.length && app.isReady()) announce();
  };
  ipcMain.handle("app.takeFolders", () => waiting.splice(0));
  app.on("open-file", (event, place) => {
    event.preventDefault();
    add([place], "/");
  });
  app.on("second-instance", (_event, argv, from) => add(placesIn(argv, from), from));
  add(placesIn(process.argv, process.cwd()), process.cwd());
}
