import { app } from "electron";
import os from "os";
import path from "path";

/** A folder of Tron's own that agents and build tools work with. Many of them fail in a path with a space, and on a Mac the app's folder has one. */
export function plainFolder(name: string) {
  const data = app.getPath("userData");
  return path.join(data.includes(" ") ? path.join(os.homedir(), ".tron") : data, name);
}
