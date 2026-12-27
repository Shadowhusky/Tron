import { IPC } from "../constants/ipc";
import type { AppMachine, Attempt, TerminalSession } from "../types";
import { isElectronApp } from "../utils/platform";
import { lookAgain } from "./conversations";
import { isFromApp } from "./mode";
import { askSaidEarly, opensWithWords } from "./said";
import { NoAnswer, onConnectionChange, reached } from "./ws-bridge";

/** A terminal that is open in the app on the computer this page comes from. */
export interface AppSession {
  id: string;
  name: string;
  /** An agent works in it, or waits for an answer. */
  working?: boolean;
  needsYou?: boolean;
  /** What for. */
  asks?: string;
  /** Something has ended there that nobody has seen yet. */
  isNew?: boolean;
  /** The other computer that it is on, where the app is connected over SSH. */
  machine?: AppMachine;
  /** That one cannot be reached now, and why the app does not try again by itself. */
  away?: string;
  /** It is on the computer itself, but no shell runs in it. */
  noShell?: TerminalSession["noShell"];
  /** Whoever sits at the computer sees this one, or has seen it last. */
  isFront?: boolean;
  /** The agent in its terminal, when what it says can be read. Known here before the terminal has been drawn. */
  agent?: string;
  /** The device that it was begun on, until somebody opens it at the computer. */
  from?: { name: string; kind: string };
  /** One of two agents that try the same for another session. */
  attempt?: Omit<Attempt, "request">;
}

const NONE: AppSession[] = [];
/** Null until the app has put back its tabs. */
let list: AppSession[] | null = null;
const watchers = new Set<() => void>();
let started = false;

function hear(next: unknown) {
  if (next === null) return;
  list = Array.isArray(next) ? next.filter((one): one is AppSession => typeof one?.id === "string" && typeof one?.name === "string") : [];
  watchers.forEach((watch) => watch());
}

function start() {
  started = true;
  const ipc = window.electron?.ipcRenderer;
  ipc?.on?.(IPC.APP_SESSIONS_CHANGED, hear);
  // The list may have changed while the connection was gone.
  onConnectionChange((connected) => connected && ipc?.invoke(IPC.APP_SESSIONS).then(hear, (error) => list ?? (error instanceof NoAnswer || hear([]))));
}

/** Pages of the app have its terminals already, so only pages in a browser hear of them. */
export function watchAppSessions(watch: () => void) {
  if (!started && !isElectronApp()) start();
  watchers.add(watch);
  return () => void watchers.delete(watch);
}

export const appSessions = () => list ?? NONE;
export const isListed = () => list !== null;

const SOON = 1_000;
/** What the app says of a session that it has just begun for this page. It comes a moment after the session itself. */
export const heardOf = (id: string) =>
  new Promise<AppSession | undefined>((resolve) => {
    const look = () => {
      const it = appSessions().find((one) => one.id === id);
      if (it) done(it);
    };
    const done = (it?: AppSession) => {
      clearTimeout(late);
      stop();
      resolve(it);
    };
    const late = setTimeout(done, SOON);
    const stop = watchAppSessions(look);
    look();
  });

/** Without a connection nobody knows what is open there, and then nothing may begin there either. */
async function learnList() {
  while (!list) {
    try {
      return hear(await window.electron?.ipcRenderer?.invoke(IPC.APP_SESSIONS));
    } catch (error) {
      if (!(error instanceof NoAnswer)) return;
      await reached();
    }
  }
}

/** What a device shows that has nothing open: what is in front on the computer, or another one that can be reached. */
export async function nextInApp(closed?: Set<string>): Promise<string | undefined> {
  if (!isFromApp()) return undefined;
  await learnList();
  const there = appSessions().filter(({ id, away, noShell }) => away === undefined && !noShell && !closed?.has(id));
  return (there.find(({ isFront }) => isFront) ?? there[0])?.id;
}

/** What a session that was begun on a device says of itself elsewhere. */
export const placeOf = ({ name, kind }: NonNullable<AppSession["from"]>) => (kind === "computer" ? "In a browser" : `On ${name}`);

/** What one says of itself in a list when no shell runs in it. */
export const noteOfNoShell = (it: NonNullable<AppSession["noShell"]>) => (it.why === "failed" ? "Not started" : it.drive ? "Offline" : it.isClosed ? "Not allowed" : "No folder");

/** From then on this page is one more screen of it. One that comes to the front is asked for its words in the same moment. */
export async function showFromApp(sessionId: string, isInFront = false) {
  const opened = window.electron!.ipcRenderer.invoke(IPC.APP_OPEN, { sessionId });
  if (isInFront && opensWithWords() && appSessions().some(({ id, agent }) => id === sessionId && agent)) askSaidEarly(sessionId);
  await opened;
  lookAgain(sessionId);
}
