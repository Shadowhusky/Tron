import { createHash, randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import files from "../shared/files.cjs";
import type stores from "../shared/stores.cjs";
import { dataDir, keptFile, onBroken, sessionsFile } from "./storage.js";

type Data = Record<string, unknown>;

const web = path.join(dataDir, "web");
const LONG_AGO = 90 * 86_400_000;
/** The page of a browser that does not tell its tabs apart. */
export const ONLY_PAGE = "main";

/** A client is one tab of one device. */
export const partsOf = (client: string) => client.split(".") as [device: string, page: string];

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
export async function convert() {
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

const names = (folder: string) => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
const changed = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** Tabs that nobody has opened for months, and everything of clients that never signed in. */
export function dropOld(known: Set<string>) {
  const isOld = (file: string) => Date.now() - changed(file) > LONG_AGO;
  for (const device of names(web)) {
    const files = names(path.join(web, device, "pages")).map((page) => path.join(web, device, "pages", page));
    if (!known.has(device) && [...files, path.join(web, device, "settings.json")].every(isOld)) {
      fs.rmSync(path.join(web, device), { recursive: true, force: true });
    } else {
      for (const file of files.filter(isOld)) fs.rmSync(file, { force: true });
    }
  }
}

/** The tabs a device has had, the last one first. */
function pagesOf(device: string) {
  const folder = path.join(web, device, "pages");
  return names(folder)
    .filter((name) => name.endsWith(".json"))
    .sort((a, b) => changed(path.join(folder, b)) - changed(path.join(folder, a)))
    .map((name) => name.slice(0, -".json".length));
}

/**
 * What a new tab shows: the page of a closed one whose sessions still run. Or the last page,
 * when the device has no other tab open. Or nothing yet.
 */
export function pageFor(device: string, open: Set<string>, running: Set<string>) {
  const free = [...new Set([...pagesOf(device), ...running])].filter((page) => !open.has(page));
  return free.find((page) => running.has(page)) ?? (open.size ? undefined : free[0]) ?? randomUUID();
}

/** When it was last looked at, for `pageFor` and `dropOld`. */
export function touch(device: string, page: string) {
  fs.utimes(path.join(web, device, "pages", `${page}.json`), new Date(), new Date(), () => {});
}

/** Out of the memory again, once it is on the disk. */
export async function putAway(device: string, page: string) {
  const name = path.join(device, "pages", `${page}.json`);
  await pages.get(name)?.write({});
  pages.delete(name);
}

/** A browser that signs in for the first time finds what it had here before there was signing in. */
export function takeOver(client: string, device: string) {
  const from = path.join(web, folderOf(client));
  if (client && fs.existsSync(from)) fs.renameSync(from, path.join(web, device));
}

/** Everything a device had here goes with it. */
export async function forget(device: string) {
  const own = [...pages].filter(([name]) => name.startsWith(device + path.sep));
  await Promise.all([settings.get(device)?.update((value) => value ?? {}), ...own.map(([, page]) => page.write({}))]);
  settings.delete(device);
  for (const [name] of own) pages.delete(name);
  fs.rmSync(path.join(web, device), { recursive: true, force: true });
}
