import { app, ipcMain } from "electron";
import path from "path";
import changes from "../../shared/changes.cjs";
import { plainFolder } from "../plainFolder";
import { finishBeforeQuit } from "../quitting";
import { pageOwner } from "./pageOwner";
import { sshSessionIds } from "./ssh";
import { getCwd } from "./terminal";

let engine: changes.Changes;
/** `asks` is the page or the device that wants to know, or to do something. */
export const answerChanges = (asked: Parameters<changes.Changes["answer"]>[0] & { sessionId: string }, asks: string) =>
  engine.answer(asked, async () => (sshSessionIds.has(asked.sessionId) ? null : getCwd(asked.sessionId)), asks);

export function registerChangesHandlers() {
  engine = new changes.Changes({ dir: path.join(app.getPath("userData"), "changes"), copies: plainFolder("copies") });
  const gone = (owner: string) => void engine.away(owner);

  ipcMain.handle("changes", (event, asked) => answerChanges(asked, pageOwner(event.sender, gone)));

  finishBeforeQuit(() => engine.isBusy, () => Promise.race([engine.close(), new Promise((resolve) => setTimeout(resolve, 1500))]));
}
