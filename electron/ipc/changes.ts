import { app, ipcMain } from "electron";
import os from "os";
import path from "path";
import changes from "../../shared/changes.cjs";
import { pageOwner } from "./pageOwner";
import { sshSessionIds } from "./ssh";
import { getCwd } from "./terminal";

export function registerChangesHandlers() {
  const data = app.getPath("userData");
  // Many build tools fail in a path with a space, and on a Mac the app's folder has one.
  const copies = path.join(data.includes(" ") ? path.join(os.homedir(), ".tron") : data, "copies");
  const engine = new changes.Changes({ dir: path.join(data, "changes"), copies });
  const gone = (owner: string) => void engine.away(owner);

  ipcMain.handle("changes", (event, asked) => {
    const { sessionId } = asked;
    return engine.answer(asked, async () => (sshSessionIds.has(sessionId) ? null : getCwd(sessionId)), pageOwner(event.sender, gone));
  });

  let noted = false;
  app.on("will-quit", (event) => {
    if (noted || !engine.isBusy) return;
    event.preventDefault();
    noted = true;
    void Promise.race([engine.close(), new Promise((resolve) => setTimeout(resolve, 1500))]).finally(() => app.quit());
  });
}
