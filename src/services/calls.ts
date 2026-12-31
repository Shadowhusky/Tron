import { IPC } from "../constants/ipc";
import { isElectronApp, isTouchDevice } from "../utils/platform";
import { onConnectionChange } from "./ws-bridge";

// Notifications on this device while no page of Tron is open here. The browser gives an address for them, and the
// computer writes to it when an agent needs somebody, see server/callDevices.ts.

/**
 * `home`: an iPhone allows them only for an app on its home screen. `https`: no browser allows them at an address that
 * it does not trust. `never`: this browser cannot do it.
 */
export type CallsState = "on" | "off" | "blocked" | "home" | "https" | "never";

const ask = <T,>(channel: string, data?: unknown) => window.electron.ipcRenderer.invoke(channel, data) as Promise<T>;
const bytesOf = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
const isSame = (key: ArrayBuffer | null, other: Uint8Array) => !!key && key.byteLength === other.length && new Uint8Array(key).every((byte, i) => byte === other[i]);

/** An iPhone or iPad. No other browser has a word for this. */
export const isApple = () => "standalone" in navigator;

/** Tron was opened from the home screen or as a program of its own, and not in a browser. */
export const isInstalled = () => (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;

/** With cookies blocked, some browsers fail already when they are asked for it. */
function worker(): ServiceWorkerContainer | undefined {
  try {
    return navigator.serviceWorker;
  } catch {
    return undefined;
  }
}

const subscribed = async () => (await worker()?.getRegistration())?.pushManager.getSubscription();
const tell = (subscription: PushSubscription, isNew = false) => ask(IPC.CALLS_WANT, { ...subscription.toJSON(), origin: location.origin, isNew });

export async function callsState(): Promise<CallsState> {
  if (!window.isSecureContext) return "https";
  if (!("PushManager" in window) || !worker()) return (navigator as { standalone?: boolean }).standalone === false ? "home" : "never";
  if (Notification.permission === "denied") return "blocked";
  const subscription = Notification.permission === "granted" && (await subscribed());
  if (!subscription || !(await ask<boolean>(IPC.CALLS_WANTED))) return "off";
  // Browsers change the address now and then.
  await tell(subscription);
  return "on";
}

/** The browser asks the service of its maker, which can take for ever without a network. */
const PATIENCE = 20_000;
const inTime = <T,>(work: Promise<T>) =>
  Promise.race([work, new Promise<never>((_, refuse) => setTimeout(() => refuse(new Error("The push service of this browser does not answer.")), PATIENCE))]);

/** Safari asks somebody only right after a press, so nothing is waited for before that. */
export async function wantCalls(): Promise<CallsState> {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return answer === "denied" ? "blocked" : "off";
  const applicationServerKey = bytesOf(await ask<string>(IPC.CALLS_KEY));
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const before = await pushManager.getSubscription();
  const holds = before && isSame(before.options.applicationServerKey, applicationServerKey);
  if (before && !holds) await before.unsubscribe();
  await tell(holds ? before : await inTime(pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })), true);
  return "on";
}

export async function refuseCalls(): Promise<CallsState> {
  await ask(IPC.CALLS_FORGET);
  await (await subscribed())?.unsubscribe();
  return "off";
}

interface InstallEvent extends Event {
  prompt: () => Promise<{ outcome: "accepted" | "dismissed" }>;
}
let install: InstallEvent | null = null;
/** Lets the browser itself ask whether to add Tron. False where it cannot, and somebody has to find it in the menu. */
export function installHere() {
  if (!install) return false;
  void install.prompt().catch(() => {});
  // It asks once.
  install = null;
  return true;
}

/**
 * What a browser needs to keep Tron as an app. An iPhone gets none: without it the icon takes along the address of the
 * page as it is, with the code that HomeScreen has put there.
 */
export function offerInstall() {
  if (isElectronApp() || isApple()) return;
  window.addEventListener("beforeinstallprompt", (event) => {
    if (!isTouchDevice()) return;
    event.preventDefault();
    install = event as InstallEvent;
  });
  document.head.append(Object.assign(document.createElement("link"), { rel: "manifest", href: "/manifest.webmanifest" }));
}

/** Somebody who types is still there for so long, see `HERE` in server/callDevices.ts. */
const TOUCHED = 15_000;

/** Tells the computer whether somebody can see this page and touches it. Nobody is called about what they see. */
export function tellPresence() {
  if (isElectronApp()) return;
  let told = 0;
  const say = (touched: boolean) => window.electron?.ipcRenderer?.send(IPC.PAGE_HERE, { visible: !document.hidden, touched });
  const touch = () => {
    if (performance.now() - told < TOUCHED && told) return;
    told = performance.now();
    say(true);
  };
  for (const sign of ["pointerdown", "keydown"]) window.addEventListener(sign, touch, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => {
    told = 0;
    say(false);
    if (!document.hidden) seen();
  });
  onConnectionChange((connected) => void (connected && say(false)));
  seen();
}

/** What the notifications said is on screen now. */
function seen() {
  void (navigator as { clearAppBadge?: () => Promise<void> }).clearAppBadge?.().catch(() => {});
  void worker()?.getRegistration().then(async (registration) => (await registration?.getNotifications())?.forEach((one) => one.close())).catch(() => {});
}

const CALLED = /^#session=(.+)$/;

/** Somebody has pressed a notification: it opens the page at the address of its session. */
export function onCalled(open: (session: string) => void) {
  const look = (hash: string) => {
    const [, session] = CALLED.exec(hash) ?? [];
    if (session) open(decodeURIComponent(session));
  };
  const lookHere = () => {
    if (!CALLED.test(location.hash)) return;
    const { hash } = location;
    history.replaceState(history.state, "", location.pathname + location.search);
    look(hash);
  };
  const hear = ({ data }: MessageEvent) => typeof data?.called === "string" && URL.canParse(data.called) && look(new URL(data.called).hash);
  window.addEventListener("hashchange", lookHere);
  worker()?.addEventListener("message", hear);
  lookHere();
  return () => {
    window.removeEventListener("hashchange", lookHere);
    worker()?.removeEventListener("message", hear);
  };
}
