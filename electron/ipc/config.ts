import { ipcMain, app } from "electron";
import files from "../../shared/files.cjs";
import stores from "../../shared/stores.cjs";
import os from "os";
import path from "path";
import { brokenFiles, keptFile, keychainState, sessionsFile } from "../storage";

export type Data = Record<string, unknown>;

let config: ReturnType<typeof keptFile<Data>>;
/** With the keys in it, for this process only. */
export const readSettings = () => config.read();

/** Somebody may have removed the file. Without a word about remote access a new one would count as one from before 1.12.1, when it was on. */
const NEW_FILE: Data = { webServer: { enabled: false } };

const hearers: ((settings: Data) => void)[] = [];
/** Tells the settings now, and after every change. */
export function onSettings(hear: (settings: Data) => void) {
  hearers.push(hear);
  config.read().then((settings) => settings && hear(settings), () => {});
}

export function registerConfigHandlers() {
  const inProfile = (...names: string[]) => path.join(app.getPath("userData"), ...names);
  config = keptFile<Data>(inProfile("tron.config.json"));
  const sessions = sessionsFile(inProfile("tron.sessions.json"));
  const remoteProfiles = keptFile<Data[]>(inProfile("remote-servers", "profiles.json"));
  // Shared with the web server, so that every device sees the same saved sessions.
  const savedTabs = keptFile<Data[]>(path.join(os.homedir(), ".tron", "saved-tabs.json"));

  ipcMain.handle("config.read", async () => (await config.read()) ?? null);
  ipcMain.handle("config.write", (_event, data: Data) => {
    for (const hear of hearers) hear(data);
    return config.write(data);
  });
  ipcMain.handle("config.change", async (_event, fields: Data) => {
    let now: Data | undefined;
    const kept = await config.update((own) => (now = stores.withFields(own ?? NEW_FILE, fields)));
    for (const hear of hearers) if (now) hear(now);
    return kept;
  });

  ipcMain.handle("sessions.read", () => sessions.read());
  ipcMain.handle("sessions.write", (_event, data: Data) => sessions.write(data));
  ipcMain.on("sessions.writeSync", (event, data: Data) => {
    event.returnValue = sessions.writeSync(data);
  });

  ipcMain.handle("savedTabs.read", async () => (await savedTabs.read()) ?? []);
  ipcMain.handle("savedTabs.write", (_event, tabs: Data[]) => savedTabs.write(tabs));

  ipcMain.handle("remote.profiles.read", async () => (await remoteProfiles.read()) ?? []);
  ipcMain.handle("remote.profiles.write", (_event, profiles: Data[]) => remoteProfiles.write(profiles));

  // Keys of older versions are plain text until a file has been read once.
  for (const file of [config, savedTabs, remoteProfiles]) void file.read().catch(() => {});

  ipcMain.handle("storage.keychain", keychainState);
  ipcMain.handle("storage.broken", () => brokenFiles);
  ipcMain.handle("storage.trouble", () => files.trouble());

  // --- System Paths ---
  ipcMain.handle("config.getSystemPaths", () => {
    const paths: Record<string, string> = {};
    for (const name of ["home", "desktop", "documents", "downloads", "temp"] as const) {
      try {
        paths[name] = app.getPath(name);
      } catch {
        // Windows says so when the folder has gone, for example with its drive.
      }
    }
    return paths;
  });
}
