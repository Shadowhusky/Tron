// The terminals that are open in the app, for devices signed in here. Each device that opens one is one more screen
// of the same shell in the app, which keeps it: closing it here only lets go of it, unless it was begun here.
import os from "os";
import * as fileTools from "../shared/fileTools.cjs";
import type { Followed } from "../shared/checks.cjs";
import type { Waiting } from "../shared/goesOn.cjs";
import { changesIn, type SavedMachine } from "../shared/lentMachines.cjs";
import type { Ended } from "../shared/programSays.cjs";
import * as shellWords from "../shared/shellWords.cjs";
import type { LastWords } from "../shared/transcript.cjs";
import { answerApp, askApp, inApp, tellApp } from "./desktop.js";
import type { EventPusher } from "./handlers/terminal.js";
import { partsOf } from "./pages.js";

/** `machine`: the other computer that it is on, where the app is connected over SSH. `away`: not now, and why not. */
export type Shared = { id: string; name: string; working: boolean; needsYou: boolean; asks?: string; isNew?: boolean; machine?: { key: string; name: string; colour: string }; away?: string; isFront?: boolean; agent?: string; from?: { name: string; kind: string } };
/** What pages send about a terminal: its id alone, or with more. */
type About = string | {
  id?: string; sessionId?: string; reconnectId?: string; data?: string; cols?: number; rows?: number; at?: number | string | null; above?: number; lines?: number; command?: string; n?: number; answer?: unknown; cwd?: string; of?: string; history?: string; act?: string; about?: unknown; prefix?: string; since?: number; have?: unknown; earlier?: boolean; words?: string; wanted?: string; on?: boolean; atHome?: boolean; isWhole?: boolean;
} | null | undefined;
interface Here {
  tellAll(channel: string, data: unknown): void;
  /** A session of this server keeps its id. A device that had it gets it back, never the app's under the same id. */
  isOwn(id: string): boolean;
  /** Whether a client may still use this computer. */
  isHere(client: string): boolean;
  deviceOf(client: string): Promise<{ id: string; name: string; kind: string }>;
  /** What the agents in the app do now. */
  heard(sessions: Shared[]): void;
  /** A long command in one of them is over. */
  ended(id: string, command: Ended): void;
  /** Which agents in the app wait for the end of a limit. */
  waits(now: Waiting): void;
  /** What was pushed from the app, with how its checks go. */
  follows(now: Followed[]): void;
  /** Machines that were saved on a device before the app had one list for all of them. They are given away once. */
  handOver(give: (machines: SavedMachine[]) => Promise<unknown>): Promise<void>;
}

/** Unknown until the app has put back its tabs. */
let shared: Shared[] | null = null;
const waiting: (() => void)[] = [];
let here: Here;
/** Those that are on another computer, or were. What is meant for one of them never happens on this one instead. */
const far = new Set<string>();
/** What pages want to know of the computer of a session. For this one the server knows it. */
const ABOUT_ITS_COMPUTER = new Set([
  ...fileTools.CHANNELS,
  "file.saveTempImage",
  "terminal.getSystemInfo",
  "terminal.getCompletions",
  "terminal.checkCommand",
  "terminal.exec",
  "project.files",
  "rules.read",
]);
/** Who shows which of them, and how output reaches each. */
const screens = new Map<string, Map<string, EventPusher>>();

const visible = () => (shared ?? []).filter(({ id }) => !here.isOwn(id));
export const machineOf = (id: string) => shared?.find((one) => one.id === id)?.machine?.name;
const shows = (id: string, client: string) => !!screens.get(id)?.has(client);

function hear(list: Shared[] | null) {
  if (!list) return;
  shared = list;
  for (const { id, machine } of list) if (machine) far.add(id);
  for (const done of waiting.splice(0)) done();
  here.tellAll("app.sessionsChanged", visible());
  here.heard(visible());
}

export function serveAppSessions(given: Here) {
  if (!inApp) return;
  here = given;
  answerApp({
    "app.output": (output: { id: string; data: string; at: number; cols: number; rows: number }) => {
      for (const push of screens.get(output.id)?.values() ?? []) push("terminal.incomingData", output);
    },
    "app.exit": ({ id, exitCode }: { id: string; exitCode: number }) => {
      for (const push of screens.get(id)?.values() ?? []) push("terminal.exit", { id, exitCode });
      screens.delete(id);
    },
    "app.sessionsChanged": hear,
    "app.conversationChanged": (change: { id: string }) => {
      for (const push of screens.get(change.id)?.values() ?? []) push("app.conversationChanged", change);
    },
    "app.command": ({ step, ask }: { step: "asks" | "gone"; ask: { id: string } }) => {
      for (const push of screens.get(ask.id)?.values() ?? []) push(`command.${step}`, ask);
    },
    "app.machinesChanged": () => here.tellAll("ssh.profilesChanged", null),
    "app.waitingChanged": here.waits,
    "app.followedChanged": here.follows,
    "app.commandEnded": ({ id, command }: { id: string; command: Ended }) => {
      if (visible().some((one) => one.id === id)) here.ended(id, command);
    },
  });
  askApp<Shared[] | null>("app.sessions").then(hear, () => {});
  askApp<Waiting>("app.waiting").then(here.waits, () => {});
  askApp<Followed[]>("app.followed").then(here.follows, () => {});
}

const idOf = (data: About) => (typeof data === "string" ? data : (data?.sessionId ?? data?.reconnectId)) ?? "";

/** Settles once the app has put back its tabs. */
const listed = () =>
  shared ? Promise.resolve() : new Promise<void>((resolve) => {
    waiting.push(resolve);
    setTimeout(resolve, 10_000);
  });

/** Before that, nobody knows whether a terminal that a device asks about is the app's. */
export const appListed = (data: About) => (!inApp || !idOf(data) || here.isOwn(idOf(data)) ? Promise.resolve() : listed());

/** Those that a page is opening or making. It asks in the same moment for what they show, and somebody may type already. */
const opening = new Map<string, Promise<unknown>>();
export function opens<T>(id: string, client: string, work: Promise<T>) {
  const key = `${client} ${id}`;
  const done = work.finally(() => opening.get(key) === done && opening.delete(key));
  opening.set(key, done);
  return done;
}
/** Settles when that is done, however it ended. Undefined for all others. Nobody has looked yet at what came. */
export function opened(data: About, client: string) {
  const { sessionId, reconnectId, id } = Object(data) as Record<string, unknown>;
  const named = [data, sessionId, reconnectId, id].find((one) => one && typeof one === "string");
  return named ? opening.get(`${client} ${named}`)?.catch(() => {}) : undefined;
}

async function open(id: string, client: string, push: EventPusher) {
  await askApp("app.attach", { id, client });
  if (!here.isHere(client)) {
    tellApp("app.detach", { id, client });
    throw new Error("This device may not use this computer any more.");
  }
  screens.set(id, (screens.get(id) ?? new Map()).set(client, push));
  return { sessionId: id, reconnected: true, inApp: {} };
}

/** Has the app open a terminal, and is a screen of it from the start. */
async function make(what: "app.create" | "app.another", about: object, client: string, push: EventPusher) {
  return shown(await askApp<{ id: string; cwd?: string }>(what, { ...about, from: await here.deviceOf(client) }), client, push);
}
async function shown({ id, cwd }: { id: string; cwd?: string }, client: string, push: EventPusher) {
  await open(id, client, push);
  return { sessionId: id, reconnected: false, cwd, inApp: { isMadeHere: true } };
}

/** A new terminal of a device is one of the app. Null without an app, and where that has no window. */
export const createInApp = async ({ cwd, of, newId: id }: { cwd?: string; of?: string; newId?: string }, client: string, push: EventPusher) => {
  if (!inApp) return null;
  await listed();
  // The page may not have heard that the first try was a success.
  if (visible().some((one) => one.id === id)) return open(id!, client, push);
  return make("app.create", { cwd, of, id }, client, push).catch(() => null);
};

/** What each device was told about saved machines. Only what it changes in that goes to the app. */
const told = new Map<string, SavedMachine[]>();
async function machinesFor(client: string) {
  await here.handOver((adopt) => askApp("app.changeMachines", { adopt }));
  const machines = await askApp<SavedMachine[]>("app.machines");
  told.set(client, machines);
  return machines;
}
async function changeMachines(client: string, written: SavedMachine[]) {
  const changes = changesIn(told.get(client) ?? (await machinesFor(client)), written);
  const done = await askApp("app.changeMachines", changes);
  told.set(client, written);
  return done;
}

/** A machine that a device connects to is one more session of the app, which has the passwords. Null where the app has no window. */
export async function connectInApp(machine: { sessionId: string }, client: string, push: EventPusher) {
  if (!inApp) return null;
  await listed();
  const made = await askApp<{ id: string; cwd?: string } | null>("app.connect", { machine, from: await here.deviceOf(client) });
  return made && shown(made, client, push);
}
/** With what is saved in the app, for a connection of this server. A page never gets to see that. */
export const withSecrets = <T extends object>(machine: T): Promise<T> => (inApp ? askApp<T>("app.withSecrets", machine) : Promise.resolve(machine));

function letGo(id: string, client: string) {
  if (!screens.get(id)?.delete(client)) return;
  if (!screens.get(id)!.size) screens.delete(id);
  tellApp("app.detach", { id, client });
}

/** What was said last in a terminal of the app that the devices know of. */
export const lastSaidInApp = (id: string, isWhole = false) => askApp<LastWords | null>("app.lastSaid", { id, isWhole });

/** Questions about a terminal of the app go to the app. Undefined for everything else. */
export function askAboutApp(channel: string, data: About, client: string, push: EventPusher): Promise<unknown> | undefined {
  if (channel === "app.sessions") return Promise.resolve(inApp && !shared ? null : visible());
  if (!inApp) return undefined;
  const more = typeof data === "object" ? data : null;
  if (channel === "ssh.profiles.read") return machinesFor(client);
  if (channel === "ssh.profiles.write") return changeMachines(client, Array.isArray(data) ? data : []);
  if (channel === "terminal.conversations") return askApp("app.conversations", { words: more?.words, have: more?.have, client });
  if (channel === "terminal.projects") return askApp("app.projects");
  const id = idOf(data);
  const isOpen = visible().some((one) => one.id === id);
  const closed = () => Promise.reject(new Error("That terminal is closed in the app."));
  // It may still be on its way.
  if (channel === "ssh.disconnect" && !here.isOwn(id)) return askApp("app.giveUp", id).then(() => true);
  // A device that asks again for one that has gone gets a shell of its own instead, as after a restart.
  if (channel === "terminal.create") return isOpen ? open(id, client, push) : far.has(id) ? closed() : undefined;
  if (channel === "app.open") return isOpen ? open(id, client, push) : closed();
  if (channel === "terminal.lastSaid" && isOpen) return lastSaidInApp(id, more?.isWhole === true);
  if (channel === "changes" && isOpen) return askApp("app.changes", { id, client, asked: more });
  if (channel === "checks" && isOpen) return askApp("app.checks", { id, client, asked: more });
  if (!shows(id, client)) return far.has(id) ? closed() : undefined;
  const asked = { id, client };
  if (channel === "app.again") return askApp("app.again", { ...asked, atHome: more?.atHome === true });
  if (channel === "app.seen") return askApp("app.seen", asked);
  if (channel === "app.conversation") return askApp("app.conversation", { ...asked, since: more?.since });
  if (channel === "app.act") return askApp("app.act", { ...asked, act: more?.act, about: more?.about });
  if (channel === "app.another") return make("app.another", { ...asked, cwd: more?.cwd }, client, push);
  if (far.has(id) && ABOUT_ITS_COMPUTER.has(channel)) return askApp("app.far", { ...asked, channel, data: more ?? {} });
  if (channel === "terminal.sessionExists") return Promise.resolve(true);
  if (channel === "terminal.getHistory") return askApp("app.history", asked);
  if (channel === "terminal.getPicture") return askApp("app.picture", { ...asked, above: more?.above });
  if (channel === "terminal.getMissed") return askApp("app.missed", { ...asked, at: more?.at });
  if (channel === "terminal.said") return askApp("app.said", { ...asked, have: more?.have, earlier: more?.earlier });
  if (channel === "terminal.saidPicture") return askApp("app.saidPicture", { ...asked, at: more?.at });
  if (channel === "terminal.limit") return askApp("app.limit", asked);
  if (channel === "terminal.goOn") return askApp("app.goOn", { ...asked, on: more?.on === true });
  if (channel === "terminal.agentWords") return askApp("app.agentWords", { ...asked, wanted: more?.wanted });
  if (channel === "terminal.readHistory") return askApp("app.readHistory", { ...asked, lines: more?.lines });
  if (channel === "terminal.getCwd") return askApp("app.cwd", asked);
  if (channel === "terminal.foreground") return askApp("app.foreground", asked);
  if (channel === "terminal.atPrompt") return askApp("app.atPrompt", asked);
  if (channel === "terminal.clearHistory") return askApp("app.clearHistory", asked);
  if (channel === "terminal.getCompletions") return askApp<string | null>("app.cwd", asked).then((cwd) => shellWords.complete(more?.prefix ?? "", cwd || os.homedir()));
  if (channel === "terminal.setHistory") return askApp("app.putAbove", { ...asked, history: more?.history });
  if (channel === "terminal.execInTerminal") return askApp("app.run", { ...asked, command: more?.command });
  return undefined;
}

/** Brings a port of the computer that a session of the app is on to this one. Undefined for every other session. */
export const forwardInApp = (id: string, client: string, to: object): Promise<{ localPort: number; error?: string }> | undefined =>
  far.has(id) ? askApp("app.far", { id, client, channel: "ssh.forward.add", data: to }) : undefined;

/** For a request beside the socket, which only says which device it is from. */
async function askBeside<T>(what: string, id: string, isTheirs: (client: string) => boolean, about: object): Promise<T> {
  const client = [...(screens.get(id)?.keys() ?? [])].find(isTheirs);
  if (!client) throw new Error("That terminal is closed in the app.");
  return askApp<T>(what, { id, client, ...about });
}

/** Keeps what was pasted for a session on another computer over there. Undefined for every other session. */
export const keepInApp = ({ sessionId: id = "", name, bytes }: { sessionId?: string; name?: string; bytes: Buffer }, isTheirs: (client: string) => boolean) =>
  far.has(id) ? askBeside<string>("app.far", id, isTheirs, { channel: "file.saveTempImage", data: { name, base64: bytes.toString("base64") } }) : undefined;

type Picture = { base64: string; mediaType: string };
/** A picture of the conversation that the app has for a session, or of the one with an agent in its terminal. */
export const pictureInApp = (id: string, isTheirs: (client: string) => boolean, at: string) =>
  isSaid(at) ? askBeside<Picture | null>("app.saidPicture", id, isTheirs, { at }) : askBeside<Picture>("app.act", id, isTheirs, { act: "picture", about: at });
/** One that an agent in the terminal has kept, see shared/transcript.cjs. */
export const isSaid = (at: string) => at.startsWith("said/");
/** Brings one there for a request that is still to come. */
export const bringToApp = (id: string, isTheirs: (client: string) => boolean, picture: object) => askBeside<string>("app.act", id, isTheirs, { act: "bring", about: picture });

/** Whether a message was about a terminal of the app that this client shows. */
export function tellAboutApp(channel: string, data: About, client: string) {
  const more = typeof data === "object" ? data : null;
  const id = (channel === "terminal.close" && typeof data === "string" ? data : more?.id) ?? "";
  if (!shows(id, client)) return false;
  if (channel === "terminal.write") tellApp("app.write", { id, client, data: more?.data });
  else if (channel === "terminal.resize") tellApp("app.resize", { id, client, cols: more?.cols, rows: more?.rows });
  else if (channel === "terminal.drawn") tellApp("app.drawn", { id, client, at: more?.at });
  else if (channel === "command.answer") tellApp("app.commandAnswer", { id, client, n: more?.n, answer: more?.answer });
  else if (channel === "terminal.close") {
    // The app knows whether it was begun there.
    tellApp("app.close", { id, client, device: partsOf(client)[0] });
    letGo(id, client);
  }
  return true;
}

/** Its connection is gone for now. The app's shells do not wait for it, and it keeps what it has open. */
export function away(client: string) {
  if ([...screens.values()].some((watching) => watching.has(client))) tellApp("app.away", client);
}

/** It is not coming back, or not allowed to. */
export function letGoAll(isGone: (client: string) => boolean) {
  for (const [id, watching] of [...screens]) for (const client of [...watching.keys()]) if (isGone(client)) letGo(id, client);
  for (const client of [...told.keys()]) if (isGone(client)) told.delete(client);
}
