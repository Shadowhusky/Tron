import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import files from "../shared/files.cjs";
import type stores from "../shared/stores.cjs";
import { dataDir, keptFile, onBroken, sessionsFile } from "./storage.js";

type Data = Record<string, unknown>;

const LONG_AGO = 90 * 86_400_000;
/** The page of a browser that does not tell its tabs apart. */
export const ONLY_PAGE = "main";

/** Where a client that did not sign in keeps its things. Only that client knows its id, so the disk does not show it. */
export const folderOf = (client: string) => createHash("sha256").update(client).digest("hex").slice(0, 32);

const settings = new Map<string, stores.KeptFile<Data>>();
const pages = new Map<string, stores.SessionsFile>();

export function settingsOf(device: string) {
  if (!settings.has(device)) settings.set(device, keptFile<Data>("web", device, "settings.json"));
  return settings.get(device)!;
}

/** What one tab of a device shows. */
export function pageOf(device: string, page: string) {
  const name = path.join(device, "pages", `${page}.json`);
  if (!pages.has(name)) pages.set(name, sessionsFile("web", name));
  return pages.get(name)!;
}

/** Up to 1.12 all clients shared two files. Each gets its own, and only then the shared one goes. Safe to run twice. */
async function convert() {
  const old: [string, (device: string) => { read(): Promise<unknown>; write(value: Data): Promise<boolean> }][] = [
    ["web-configs.json", settingsOf],
    ["web-sessions.json", (device) => pageOf(device, ONLY_PAGE)],
  ];
  for (const [name, target] of old) {
    const file = path.join(dataDir, name);
    const clients = files.readJson<Record<string, Data | null>>(file, onBroken);
    if (!clients) continue;
    let all = true;
    for (const [client, value] of Object.entries(clients)) {
      const own = target(folderOf(client));
      if (value && !(await own.read())) all = (await own.write(value)) && all;
    }
    if (all) fs.rmSync(file);
  }
  settings.clear();
  pages.clear();
}

/** Tabs that nobody has opened for months. */
function dropOldPages() {
  const web = path.join(dataDir, "web");
  for (const device of fs.existsSync(web) ? fs.readdirSync(web) : []) {
    const folder = path.join(web, device, "pages");
    for (const page of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
      const file = path.join(folder, page);
      if (Date.now() - fs.statSync(file).mtimeMs > LONG_AGO) fs.rmSync(file);
    }
  }
}

/** Nobody is served before the old files are in their new places. */
export const ready = convert()
  .then(dropOldPages)
  .catch((error: Error) => console.error("[Tron Web] Old files could not be converted:", error.message));
