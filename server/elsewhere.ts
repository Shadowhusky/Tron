// The terminals that are open in the app, for devices signed in here. Each device that opens one is one more screen
// of the same shell in the app, which keeps it: closing it here only lets go of it.
import type { Ended } from "../shared/programSays.cjs";
import { answerApp, askApp, inApp, tellApp } from "./desktop.js";
import type { EventPusher } from "./handlers/terminal.js";

export type Shared = { id: string; name: string; working: boolean; needsYou: boolean };
/** What pages send about a terminal: its id alone, or with more. */
type About = string | {
  id?: string; sessionId?: string; reconnectId?: string; data?: string; cols?: number; rows?: number; at?: number | null; above?: number; lines?: number; command?: string; n?: number; answer?: unknown;
} | null | undefined;
interface Here {
  tellAll(channel: string, data: unknown): void;
  /** A session of this server keeps its id. A device that had it gets it back, never the app's under the same id. */
  isOwn(id: string): boolean;
  /** Whether a client may still use this computer. */
  isHere(client: string): boolean;
  /** What the agents in the app do now. */
  heard(sessions: Shared[]): void;
  /** A long command in one of them is over. */
  ended(id: string, command: Ended): void;
}

/** Unknown until the app has put back its tabs. */
let shared: Shared[] | null = null;
const waiting: (() => void)[] = [];
let here: Here;
/** Who shows which of them, and how output reaches each. */
const screens = new Map<string, Map<string, EventPusher>>();

const visible = () => (shared ?? []).filter(({ id }) => !here.isOwn(id));
const shows = (id: string, client: string) => !!screens.get(id)?.has(client);

function hear(list: Shared[] | null) {
  if (!list) return;
  shared = list;
  for (const done of waiting.splice(0)) done();
  here.tellAll("app.sessionsChanged", visible());
  here.heard(visible());
}

export function serveAppSessions(given: Here) {
  if (!inApp) return;
  here = given;
  answerApp({
    "app.output": ({ id, data, at }: { id: string; data: string; at: number }) => {
      for (const push of screens.get(id)?.values() ?? []) push("terminal.incomingData", { id, data, at });
    },
    "app.exit": ({ id, exitCode }: { id: string; exitCode: number }) => {
      for (const push of screens.get(id)?.values() ?? []) push("terminal.exit", { id, exitCode });
      screens.delete(id);
    },
    "app.sessionsChanged": hear,
    "app.command": ({ step, ask }: { step: "asks" | "gone"; ask: { id: string } }) => {
      for (const push of screens.get(ask.id)?.values() ?? []) push(`command.${step}`, ask);
    },
    "app.commandEnded": ({ id, command }: { id: string; command: Ended }) => {
      if (visible().some((one) => one.id === id)) here.ended(id, command);
    },
  });
  askApp<Shared[] | null>("app.sessions").then(hear, () => {});
}

/** Until the app has put back its tabs, nobody knows whether a terminal that a device asks for again is the app's. */
export function appListed() {
  if (!inApp || shared) return Promise.resolve();
  return new Promise<void>((resolve) => {
    waiting.push(resolve);
    setTimeout(resolve, 10_000);
  });
}

async function open(id: string, client: string, push: EventPusher) {
  await askApp("app.attach", { id, client });
  if (!here.isHere(client)) {
    tellApp("app.detach", { id, client });
    throw new Error("This device may not use this computer any more.");
  }
  screens.set(id, (screens.get(id) ?? new Map()).set(client, push));
  return { sessionId: id, reconnected: true };
}

function letGo(id: string, client: string) {
  if (!screens.get(id)?.delete(client)) return;
  if (!screens.get(id)!.size) screens.delete(id);
  tellApp("app.detach", { id, client });
}

/** Questions about a terminal of the app go to the app. Undefined for everything else. */
export function askAboutApp(channel: string, data: About, client: string, push: EventPusher): Promise<unknown> | undefined {
  if (channel === "app.sessions") return Promise.resolve(inApp ? visible() : []);
  if (!inApp) return undefined;
  const more = typeof data === "object" ? data : null;
  const id = (typeof data === "string" ? data : (more?.sessionId ?? more?.reconnectId)) ?? "";
  const isOpen = visible().some((one) => one.id === id);
  // A device that asks again for one that has gone gets a shell of its own instead, as after a restart.
  if (channel === "terminal.create") return isOpen ? open(id, client, push) : undefined;
  if (channel === "app.open") return isOpen ? open(id, client, push) : Promise.reject(new Error("That terminal is closed in the app."));
  if (!shows(id, client)) return undefined;
  const asked = { id, client };
  if (channel === "terminal.sessionExists") return Promise.resolve(true);
  if (channel === "terminal.getHistory") return askApp("app.history", asked);
  if (channel === "terminal.getPicture") return askApp("app.picture", { ...asked, above: more?.above });
  if (channel === "terminal.getMissed") return askApp("app.missed", { ...asked, at: more?.at });
  if (channel === "terminal.readHistory") return askApp("app.readHistory", { ...asked, lines: more?.lines });
  if (channel === "terminal.getCwd") return askApp("app.cwd", asked);
  if (channel === "terminal.foreground") return askApp("app.foreground", asked);
  if (channel === "terminal.atPrompt") return askApp("app.atPrompt", asked);
  if (channel === "terminal.execInTerminal") return askApp("app.run", { ...asked, command: more?.command });
  return undefined;
}

/** Whether a message was about a terminal of the app that this client shows. */
export function tellAboutApp(channel: string, data: About, client: string) {
  const more = typeof data === "object" ? data : null;
  const id = (channel === "terminal.close" && typeof data === "string" ? data : more?.id) ?? "";
  if (!shows(id, client)) return false;
  if (channel === "terminal.write") tellApp("app.write", { id, client, data: more?.data });
  else if (channel === "terminal.resize") tellApp("app.resize", { id, client, cols: more?.cols, rows: more?.rows });
  else if (channel === "terminal.drawn") tellApp("app.drawn", { id, client, at: more?.at });
  else if (channel === "command.answer") tellApp("app.commandAnswer", { id, client, n: more?.n, answer: more?.answer });
  else if (channel === "terminal.close") letGo(id, client);
  return true;
}

/** Its connection is gone for now. The app's shells do not wait for it, and it keeps what it has open. */
export function away(client: string) {
  if ([...screens.values()].some((watching) => watching.has(client))) tellApp("app.away", client);
}

/** It is not coming back, or not allowed to. */
export function letGoAll(isGone: (client: string) => boolean) {
  for (const [id, watching] of [...screens]) for (const client of [...watching.keys()]) if (isGone(client)) letGo(id, client);
}
