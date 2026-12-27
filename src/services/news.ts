import { useSyncExternalStore } from "react";
import { IPC } from "../constants/ipc";
import { STORAGE_KEYS } from "../constants/storage";
import { isElectronApp, isTouchDevice } from "../utils/platform";
import { appSessions, watchAppSessions } from "./appSessions";
import { memory, storedList } from "./memory";
import { savedSessions } from "./savedSessions";

/** So many are kept. Closed sessions are among them, and nobody asks for those. */
const MOST = 100;

/** Sessions of this page in which something has ended while nobody looked. */
const own = new Set<string>();
let onScreen: ReadonlySet<string> = new Set();
let news: ReadonlySet<string> = new Set();
const watchers = new Set<() => void>();
let started = false;

/** In the app beside its sessions, where a crash takes nothing away. */
async function readKept() {
  const kept = isElectronApp() ? (await savedSessions())?._news : storedList(STORAGE_KEYS.NEWS);
  if (Array.isArray(kept)) for (const id of kept) if (typeof id === "string") own.add(id);
}
/** True when that is a change. The tabs of a browser keep theirs in one list. */
function note(id: string, isNew: boolean) {
  if (own.has(id) === isNew) return false;
  const change = (list: Set<string>) => {
    list[isNew ? "add" : "delete"](id);
    return [...list].slice(-MOST);
  };
  const _news = change(own);
  if (isElectronApp()) void window.electron?.ipcRenderer?.writeSessions?.({ _news })?.catch?.(() => {});
  else memory.set(STORAGE_KEYS.NEWS, JSON.stringify(change(new Set(storedList(STORAGE_KEYS.NEWS)))));
  return true;
}

/** A phone has no window in front of others. What it shows is in sight. */
const isSomebodyThere = () => (isTouchDevice() ? !document.hidden : document.hasFocus());
const isInSight = (id: string) => onScreen.has(id) && isSomebodyThere();
/** For its own sessions the app decides, so what was seen at the computer is not new on a phone. */
const isOfApp = (id: string) => appSessions().some((one) => one.id === id);

function refresh() {
  for (const id of onScreen) if (isInSight(id)) note(id, false);
  const now = [...own].filter((id) => !isOfApp(id));
  for (const { id, isNew } of appSessions()) {
    if (!isNew) continue;
    if (isInSight(id)) window.electron?.ipcRenderer?.invoke(IPC.APP_SEEN, { sessionId: id }).catch(() => {});
    else now.push(id);
  }
  if (now.length === news.size && now.every((id) => news.has(id))) return;
  news = new Set(now);
  watchers.forEach((watch) => watch());
}

function start() {
  started = true;
  watchAppSessions(refresh);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  void readKept().then(refresh);
  refresh();
}

/** Something has ended there. */
export function addNews(id: string) {
  if (isOfApp(id) || isInSight(id)) return;
  note(id, true);
  refresh();
}

/** Somebody has seen it on a device. */
export function hasSeen(id: string) {
  if (note(id, false)) refresh();
}

/** These sessions are on the screen now. */
export function showsNow(ids: ReadonlySet<string>) {
  onScreen = ids;
  if (!started) start();
  else refresh();
}

function watch(then: () => void) {
  if (!started) start();
  watchers.add(then);
  return () => void watchers.delete(then);
}
/** The sessions in which something has ended that nobody has seen yet. */
export const useNews = () => useSyncExternalStore(watch, () => news);

/** Where to go next: the session after this one that needs somebody, or else one with something new. */
export function nextCalling(ids: string[], from: string | null, needs: (id: string) => boolean, isNew: (id: string) => boolean) {
  const at = from ? ids.indexOf(from) : -1;
  const others = [...ids.slice(at + 1), ...ids.slice(0, Math.max(0, at))];
  return others.find(needs) ?? others.find(isNew);
}
