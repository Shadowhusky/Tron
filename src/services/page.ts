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

/** Storage can be blocked. Then everything lasts as long as the page. */
const guarded = <T>(act: () => T) => {
  try {
    return act();
  } catch {
    return undefined;
  }
};

let token = "";
export const deviceToken = () => guarded(() => localStorage.getItem(TOKEN)) ?? token;
export function keepToken(given: string) {
  token = given;
  guarded(() => localStorage.setItem(TOKEN, given));
}
/** What this browser will be known by once its code has let it in. */
interface Coming {
  token: string;
  code: string;
}
let inMemory: Coming | null = null;
export const coming = () => guarded(() => JSON.parse(sessionStorage.getItem(COMING) ?? "null") as Coming | null) ?? inMemory;
/** It makes that itself, for the answer of the server can get lost. With the same code it is the same one. */
export function comeWith(code: string): Coming {
  const before = coming();
  if (before && code && before.code === code) return before;
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  inMemory = { token, code };
  guarded(() => sessionStorage.setItem(COMING, JSON.stringify(inMemory)));
  return inMemory;
}
export function hasCome() {
  inMemory = null;
  guarded(() => sessionStorage.removeItem(COMING));
}
/** One tab that signs in does it for all of this browser. */
export const onTokenElsewhere = (then: () => void) =>
  window.addEventListener("storage", ({ key, newValue }) => {
    if (key === TOKEN && newValue) then();
  });

let page = guarded(() => sessionStorage.getItem(THIS_TAB)) ?? "";
/** Whose layout has been read. Without an answer from the server that is a guess. */
let shown: string | undefined;

export const tabPage = () => page;

const readTabs = () => guarded(() => JSON.parse(localStorage.getItem(LAST_TABS) ?? "[]") as string[]) ?? [];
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
  guarded(() => {
    // A server before 1.13 has one layout for everybody, so the next guess is that one too.
    if (!name) return sessionStorage.removeItem(THIS_TAB), localStorage.removeItem(LAST_TABS);
    sessionStorage.setItem(THIS_TAB, name);
    const tabs = [name, ...readTabs().filter((other) => other !== name)].slice(0, MOST_TABS);
    localStorage.setItem(LAST_TABS, JSON.stringify(tabs));
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(`${LAYOUT}:`) && !tabs.some((tab) => key === keyOf(tab))) localStorage.removeItem(key);
    }
    const before = localStorage.getItem(LAYOUT);
    localStorage.removeItem(LAYOUT);
    if (before && !localStorage.getItem(keyOf(name))) localStorage.setItem(keyOf(name), before);
  });
  return fits;
}

/** Tells whether a session is in the layout of another tab, open or not. */
export function otherTabs() {
  const layouts = readTabs().flatMap((tab) => (tab === page ? [] : (guarded(() => localStorage.getItem(keyOf(tab))) ?? [])));
  return (sessionId: string) => layouts.some((layout) => layout.includes(sessionId));
}

function clear(keep?: string) {
  guarded(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith("tron") && key !== keep) localStorage.removeItem(key);
  });
}

/** This browser may not use the computer any more, so nothing of it stays here. */
export function forgetDevice() {
  token = page = "";
  clear();
  guarded(() => sessionStorage.setItem(THIS_TAB, REMOVED));
}
// A page that goes away saves a few last things.
if (page === REMOVED) {
  forgetDevice();
  guarded(() => sessionStorage.removeItem(THIS_TAB));
}

/** Forgets what this browser remembers, but not that it is signed in. In a browser this tab starts empty then. */
export function startOver() {
  clear(TOKEN);
  if (page) guarded(() => sessionStorage.setItem(THIS_TAB, `${Date.now()}`));
}

/** What is on the screen belongs to somebody else now, so nobody is asked whether to leave it. */
export function loadAgain() {
  window.addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), { capture: true });
  location.reload();
}
