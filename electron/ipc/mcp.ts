import { app, BrowserWindow, ipcMain } from "electron";
import os from "os";
import path from "path";
import mcp from "../../shared/mcp.cjs";
import { keptFile } from "../storage";

let tools: InstanceType<typeof mcp.Tools> | undefined;

const kept = (name: string) => keptFile(path.join(os.homedir(), ".tron", name));

export function registerMcpHandlers() {
  for (const channel of mcp.CHANNELS)
    ipcMain.handle(channel, (_event, data) => {
      tools ??= new mcp.Tools({
        home: os.homedir(),
        version: app.getVersion(),
        kept: kept("mcp.json"),
        keys: kept("mcp-keys.json"),
        known: kept("mcp-tools.json"),
        changed: () => BrowserWindow.getAllWindows().forEach((window) => window.webContents.send("mcp.changed")),
      });
      return tools.handle(channel, data);
    });
}

export const stopTools = () => tools?.stopAll();
