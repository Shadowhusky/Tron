import { memory, onElsewhere, tabMemory } from "./memory";

/**
 * What this browser is to the server it came from. The device has a token, which it got when it was
 * let in. Each tab is a page of its own, so that two of them never fight over the same sessions.
 */
const TOKEN = "tron_device_token";
const COMING = "tron_coming";
const THIS_TAB = "tron_page";
const LAST_TABS = "tron_pages";
const LAYOUT = "tron_layout_v1";
const MOST_TABS = 5;
const REMOVED = "removed";

const parsed = <T>(text: string | null) => {
  try {
    return JSON.parse(text ?? "null") as T | null;
  } catch {
    return null;
  }
};

export const deviceToken = () => memory.get(TOKEN) ?? "";
export const keepToken = (given: string) => memory.set(TOKEN, given);

const askKnown = (token?: string) =>
  fetch("/api/device", { method: "POST", headers: token ? { "x-tron-token": token } : {}, signal: AbortSignal.timeout(4_000) });
/** The computer keeps it for this browser also in a cookie, which outlives this storage and goes along to the home screen. */
export const rememberDevice = () => void askKnown(deviceToken()).catch(() => {});
export async function recallDevice() {
  const known: { token?: unknown } | null = await askKnown().then((answer) => (answer.status === 200 ? answer.json() : null)).catch(() => null);
  if (typeof known?.token === "string" && !deviceToken()) keepToken(known.token);
}

/** What this browser will be known by once its code has let it in. */
interface Coming {
  token: string;
  code: string;
}
export const coming = () => parsed<Coming>(tabMemory.get(COMING));
/** It makes that itself, for the answer of the server can get lost. With the same code it is the same one. */
export function comeWith(code: string): Coming {
  const before = coming();
  if (before && code && before.code === code) return before;
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  tabMemory.set(COMING, JSON.stringify({ token, code }));
  return { token, code };
}
export const hasCome = () => tabMemory.drop(COMING);
/** One tab that signs in does it for all of this browser. */
export const onTokenElsewhere = (then: () => void) => onElsewhere(TOKEN, (token) => token && then());

let page = tabMemory.get(THIS_TAB) ?? "";
/** Whose layout has been read. Without an answer from the server that is a guess. */
let shown: string | undefined;

export const tabPage = () => page;

const readTabs = () => parsed<string[]>(memory.get(LAST_TABS)) ?? [];
const keyOf = (of: string) => (of ? `${LAYOUT}:${of}` : LAYOUT);

/** Where this tab keeps its layout. The app and servers before 1.13 have only one. */
export function layoutKey() {
  shown ??= page || readTabs()[0] || "";
  return keyOf(shown);
}

/** The server has said which page this tab is. False when another one is on the screen by now. */
export function settlePage(name = "") {
  const fits = shown === undefined || shown === name;
  page = shown = name;
  // A server before 1.13 has one layout for everybody, so the next guess is that one too.
  if (!name) {
    tabMemory.drop(THIS_TAB);
    memory.drop(LAST_TABS);
    return fits;
  }
  tabMemory.set(THIS_TAB, name);
  const tabs = [name, ...readTabs().filter((other) => other !== name)].slice(0, MOST_TABS);
  memory.set(LAST_TABS, JSON.stringify(tabs));
  for (const key of memory.keys()) {
    if (key.startsWith(`${LAYOUT}:`) && !tabs.some((tab) => key === keyOf(tab))) memory.drop(key);
  }
  const before = memory.get(LAYOUT);
  memory.drop(LAYOUT);
  if (before && !memory.get(keyOf(name))) memory.set(keyOf(name), before);
  return fits;
}

/** Tells whether a session is in the layout of another tab, open or not. */
export function otherTabs() {
  const layouts = readTabs().flatMap((tab) => (tab === page ? [] : (memory.get(keyOf(tab)) ?? [])));
  return (sessionId: string) => layouts.some((layout) => layout.includes(sessionId));
}

function clear(keep?: string) {
  for (const key of memory.keys()) if (key.startsWith("tron") && key !== keep) memory.drop(key);
}

/** This browser may not use the computer any more, so nothing of it stays here. */
export function forgetDevice() {
  page = "";
  clear();
  tabMemory.set(THIS_TAB, REMOVED);
}
// A page that goes away saves a few last things.
if (page === REMOVED) {
  forgetDevice();
  tabMemory.drop(THIS_TAB);
}

/** Forgets what this browser remembers, but not that it is signed in. In a browser this tab starts empty then. */
export function startOver() {
  clear(TOKEN);
  if (page) tabMemory.set(THIS_TAB, `${Date.now()}`);
}

/** What is on the screen belongs to somebody else now, so nobody is asked whether to leave it. */
export function loadAgain() {
  window.addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), { capture: true });
  location.reload();
}
