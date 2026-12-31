import { ipcMain } from "electron";
import { CliAgentManager } from "./cliAgentCore";
import { pageOwner } from "./pageOwner";

const manager = new CliAgentManager();

/** A run belongs to the renderer that started it: a reload, crash or close of
 *  that renderer loses the run's UI state, so its runs are stopped. */
const stopRuns = (owner: string) => manager.stopAll(owner);

export function registerCliAgentHandlers() {
  ipcMain.handle("cliAgent.detect", (_event, force) => manager.detect(force === true));
  ipcMain.handle("cliAgent.models", (_event, kind) => manager.models(kind));
  ipcMain.handle("cliAgent.start", (event, data) => {
    const wc = event.sender;
    return manager.start(data, (ev) => {
      if (!wc.isDestroyed()) wc.send("cliAgent.event", ev);
    }, pageOwner(wc, stopRuns));
  });
  ipcMain.handle("cliAgent.respond", (_event, data) => manager.respond(data));
  ipcMain.handle("cliAgent.stop", (_event, runId) => manager.stop(runId));
  ipcMain.handle("cliAgent.complete", (_event, data) => manager.complete(data));
}

export function cleanupAllCliAgentRuns() {
  manager.stopAll();
}
