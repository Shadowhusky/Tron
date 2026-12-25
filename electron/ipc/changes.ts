import { app, ipcMain } from "electron";
import os from "os";
import path from "path";
import changes from "../../shared/changes.cjs";
import { finishBeforeQuit } from "../quitting";
import { pageOwner } from "./pageOwner";
import { sshSessionIds } from "./ssh";
import { getCwd } from "./terminal";

let engine: changes.Changes;
/** `asks` is the page or the device that wants to know, or to do something. */
export const answerChanges = (asked: Parameters<changes.Changes["answer"]>[0] & { sessionId: string }, asks: string) =>
  engine.answer(asked, async () => (sshSessionIds.has(asked.sessionId) ? null : getCwd(asked.sessionId)), asks);

export function registerChangesHandlers() {
  const data = app.getPath("userData");
  // Many build tools fail in a path with a space, and on a Mac the app's folder has one.
  const copies = path.join(data.includes(" ") ? path.join(os.homedir(), ".tron") : data, "copies");
  engine = new changes.Changes({ dir: path.join(data, "changes"), copies });
  const gone = (owner: string) => void engine.away(owner);

  ipcMain.handle("changes", (event, asked) => answerChanges(asked, pageOwner(event.sender, gone)));

  finishBeforeQuit(() => engine.isBusy, () => Promise.race([engine.close(), new Promise((resolve) => setTimeout(resolve, 1500))]));
}
