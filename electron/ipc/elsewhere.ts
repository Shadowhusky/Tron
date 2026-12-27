// Sessions of this computer, elsewhere: devices signed in to the web server open the app's terminals. The same shell,
// not a copy: each device is one more screen of it at the shells' host, relayed by this process to the server.
import { ipcMain, powerMonitor, type BrowserWindow } from "electron";
import { keyFor, lentModels } from "../../shared/lent.cjs";
import { deviceLooks, goesOn } from "../awake";
import { answerChanges } from "./changes";
import { answerChecks, checks, followed } from "./checks";
import { readSettings } from "./config";
import type { Changes } from "../../shared/lentMachines.cjs";
import type { Wanted } from "../../shared/pastConversations.cjs";
import type { Have } from "../../shared/transcript.cjs";
import type { CommandAnswer } from "../../shared/tronCommand.cjs";
import { ELSEWHERE } from "./sizes";
import { machines, type SSHConnectionConfig, type SSHProfile } from "./ssh";
import type { Heard, Order } from "./shells";
import { agentWords, far, findConversations, findProjects, historyOf, host, lastSaidIn, limits, onDevices, pictureOf, saidIn, saidPicture } from "./terminal";
import { serveFromApp } from "./web-server";

type Machine = { key: string; name: string; colour: string };
/** Why a session of this computer has no shell, see `TerminalSession.noShell`. */
type NoShell = Partial<Record<"why" | "text" | "folder" | "drive", string>> & { isClosed?: boolean };
/** `machine`: the other computer that it is on, where the app is connected over SSH. `away`: not now, and why not. */
type Named = { id: string; name: string; working: boolean; needsYou: boolean; asks?: string; isNew?: boolean; machine?: Machine; away?: string; noShell?: NoShell; isFront?: boolean; agent?: string; from?: From; attempt?: Attempt };
/** One of two agents that try the same for another session, see `Attempt` in src/types. */
type Attempt = { id: string; of: string; side: number; agent: string; copy: string; toldAt?: number; doneAt?: number; isStuck?: boolean; isCut?: boolean };
/** What the device is called that a session was begun on. Its `id` stays in the app. */
type From = { name: string; kind: string };
type Asked = { id: string; client: string };

/** This process's own screen at the host. It is there only while a device shows one of the shells. */
const RELAY = `${ELSEWHERE}app`;
const screenOf = (client: string) => ELSEWHERE + client;

/** What the page calls its terminals. Unknown until it has put back its tabs. */
let named: Named[] | null = null;
/** Screens of devices, by the session they show. */
const watched = new Map<string, Set<string>>();
const questions = new Map<number, (answer: unknown) => void>();
let asked = 0;
let tellServer: ((what: string, data?: unknown) => void) | null = null;

const isHere = (id: string) => host.sessions.has(id);
const hasNoShell = (id: string) => !!named?.some((one) => one.id === id && one.noShell);
/** One on another computer stays open while that cannot be reached, and so does one here that waits for its folder. */
const isThere = (id: string) => far.has(id) || hasNoShell(id) || !!named?.some((one) => one.id === id && one.away !== undefined);
const open = () => named && named.filter(({ id }) => isHere(id) || isThere(id));
const tell = (order: Order) => (isHere(order.id) ? host.tell(order) : far.tell(order));
type Method = keyof typeof far.calls;
/** Asks for something of a session where it is. */
const call = (method: Method, id: string, ...more: unknown[]): unknown => {
  const args = [id, ...more] as never;
  return isHere(id) || hasNoShell(id) ? host.call(method, ...args) : (far.calls[method] as (...args: never) => unknown)(...args);
};

function heard(message: Heard) {
  if (message.type === "asked") {
    questions.get(message.n!)?.(message.answer ?? null);
    questions.delete(message.n!);
  } else if (!watched.has(message.id)) {
    return;
  } else if (message.type === "data") {
    const { id, data, at, cols, rows } = message;
    tellServer?.("app.output", { id, data, at, cols, rows });
  } else if (message.type === "exit") {
    watched.delete(message.id);
    relayWhileWatched();
    tellServer?.("app.exit", { id: message.id, exitCode: message.exitCode });
  }
}

function relayWhileWatched() {
  far.hear = watched.size ? heard : null;
  if (watched.size) host.watch(RELAY, heard as (message: unknown) => void);
  else host.unwatch(RELAY);
}

function attach({ id, client }: Asked) {
  if (!isHere(id) && !isThere(id)) throw new Error("That terminal is closed in the app.");
  deviceLooks();
  watched.set(id, (watched.get(id) ?? new Set()).add(screenOf(client)));
  relayWhileWatched();
}

/** Nobody sees it there now: no shell waits for it, and its size counts no more. */
const rest = (id: string, screen: string) => tell({ type: "left", id, screen });

function detach({ id, client }: Asked) {
  const screens = watched.get(id);
  if (!screens?.delete(screenOf(client))) return;
  rest(id, screenOf(client));
  if (!screens.size) {
    watched.delete(id);
    page()?.webContents.send("app.wishes", { what: "rest", sessionId: id });
  }
  relayWhileWatched();
}

/** Asked at the screen, the answer comes after the output that is still on its way: nothing arrives twice. */
function ask(type: "terminal.getHistory" | "terminal.getPicture", id: string, above?: number): Promise<unknown> {
  if (hasNoShell(id)) return type === "terminal.getHistory" ? historyOf(id) : pictureOf(id, above);
  if (!isHere(id)) return Promise.resolve(call(type === "terminal.getHistory" ? "history" : "picture", id, above));
  const n = ++asked;
  return new Promise((resolve) => {
    questions.set(n, resolve);
    if (host.post(RELAY, { type, id, n, above })) return;
    questions.delete(n);
    resolve((type === "terminal.getHistory" ? host.call("history", id) : host.call("picture", id, above)).catch(() => null));
  });
}

const isSize = (value: unknown, most: number) => Number.isInteger(value) && (value as number) > 0 && (value as number) <= most;

/** Only what a device has opened can be used through it. */
function shows({ id, client }: Asked) {
  const has = !!watched.get(id)?.has(screenOf(client));
  if (has) deviceLooks();
  return has;
}
function opened(asked: Asked) {
  if (!shows(asked)) throw new Error("Open that terminal first.");
}

/** After so many seconds without a key or the mouse somebody has left the computer. */
const LEFT = 60;

/** Connecting to another computer takes a while. */
const PATIENCE = 30_000;
/** For an agent that goes on within so long, the computer stays awake. */
const NIGHT_MS = 8 * 60 * 60_000;
/** A shell of this one does not. */
const STARTS = 5_000;
let page: () => BrowserWindow | null = () => null;
type Device = From & { id: string };
type Granted = { value?: unknown; error?: string };
const wishes = new Map<number, (done: Granted) => void>();
/** What only the page of the app can do for a device, see `useShareSessions`. */
function wish(what: "new" | "another" | "again" | "close" | "conversation" | "act" | "connect", about: { id?: string; sessionId?: string; machine?: SSHConnectionConfig; cwd?: string; of?: string; from?: Device; device?: string; act?: string; about?: unknown; since?: number; atHome?: boolean }, patience = PATIENCE) {
  const n = ++asked;
  return new Promise<unknown>((resolve, reject) => {
    const late = setTimeout(() => settle({ error: "The app did not answer." }), patience);
    const settle = ({ value, error }: Granted) => {
      clearTimeout(late);
      wishes.delete(n);
      if (error) reject(new Error(error));
      else resolve(value);
    };
    wishes.set(n, settle);
    const contents = page()?.webContents;
    if (contents) contents.send("app.wishes", { n, what, ...about });
    else settle({ error: "The window of the app is closed." });
  });
}

const answers = {
  /** Then a notice there is enough, and no phone has to ring. */
  "app.isSomebodyHere": () => !process.env.TRON_TEST_AWAY && powerMonitor.getSystemIdleState(LEFT) === "active",
  "app.models": async () => lentModels(await readSettings()),
  /** Only the web server asks this, and it says where the request goes. */
  "app.key": async ({ provider, origin }: { provider: string; origin: string }) => keyFor(await readSettings(), provider, origin),
  "app.sessions": open,
  "app.conversations": ({ client, ...wanted }: Wanted & { client: string }) => findConversations(wanted, client),
  "app.projects": findProjects,
  "app.attach": attach,
  "app.detach": detach,
  "app.history": (asked: Asked) => (opened(asked), ask("terminal.getHistory", asked.id)),
  "app.picture": (asked: Asked & { above?: number }) => (opened(asked), ask("terminal.getPicture", asked.id, asked.above)),
  "app.missed": (asked: Asked & { at: number | null }) => (opened(asked), call("missed", asked.id, asked.at)),
  "app.said": ({ have, earlier, ...asked }: Asked & { have?: Have; earlier?: boolean }) => (opened(asked), saidIn(asked.id, have, earlier)),
  /** A device shows this in its list, before it opens one of them. */
  "app.lastSaid": ({ id, isWhole }: { id: string; isWhole?: boolean }) => lastSaidIn(id, isWhole),
  "app.saidPicture": ({ at, ...asked }: Asked & { at: string }) => (opened(asked), saidPicture(asked.id, at)),
  "app.agentWords": ({ wanted, ...asked }: Asked & { wanted?: string }) => (opened(asked), agentWords(asked.id, wanted)),
  "app.limit": (asked: Asked) => (opened(asked), limits.agents.limit(asked.id)),
  "app.goOn": ({ on, ...asked }: Asked & { on: boolean }) => (opened(asked), limits.agents.want(asked.id, on)),
  "app.waiting": () => limits.agents.waiting(),
  "app.readHistory": (asked: Asked & { lines?: number }) => (opened(asked), call("readHistory", asked.id, asked.lines)),
  "app.cwd": (asked: Asked) => (opened(asked), call("cwd", asked.id)),
  "app.foreground": (asked: Asked) => (opened(asked), call("foreground", asked.id)),
  "app.atPrompt": (asked: Asked) => (opened(asked), call("atPrompt", asked.id)),
  "app.clearHistory": (asked: Asked) => (opened(asked), call("clearHistory", asked.id)),
  /** The work of two agents is compared without opening their sessions, so reading is for whoever knows of a session. */
  "app.changes": ({ id, client, asked }: Asked & { asked: Parameters<typeof answerChanges>[0] }) => {
    if (!/^(read|lines)$/.test(asked?.call)) opened({ id, client });
    return answerChanges({ ...asked, sessionId: id }, screenOf(client));
  },
  "app.checks": ({ id, client, asked }: Asked & { asked: Parameters<typeof answerChecks>[0] }) => (opened({ id, client }), answerChecks({ ...asked, sessionId: id })),
  "app.followed": () => followed(),
  "app.run": (asked: Asked & { command: string }) => (opened(asked), call("run", asked.id, String(asked.command))),
  /** Without a password among them. A device can only ask to be connected, see `app.connect`. */
  "app.machines": machines.lent,
  "app.changeMachines": (changes: Changes<SSHProfile>) => machines.change(changes),
  /** For the web server alone, where there is no window that could connect. */
  "app.withSecrets": (machine: SSHConnectionConfig) => machines.withSecrets(machine),
  "app.connect": async ({ machine, from }: { machine: SSHConnectionConfig; from: Device }) => (page() ? wish("connect", { machine: await machines.withSecrets(machine), from }) : null),
  "app.giveUp": (id: string) => machines.giveUp(id),
  "app.create": (about: { id?: string; cwd?: string; of?: string; from: Device }) => wish("new", about, STARTS),
  "app.putAbove": ({ history, ...asked }: Asked & { history: string }) => (opened(asked), isHere(asked.id) && host.call("setHistory", asked.id, String(history))),
  "app.another": ({ cwd, from, ...asked }: Asked & { cwd?: string; from: Device }) => (opened(asked), wish("another", { sessionId: asked.id, cwd, from })),
  "app.again": ({ atHome, ...asked }: Asked & { atHome: boolean }) => (opened(asked), wish("again", { sessionId: asked.id, atHome })),
  "app.seen": (asked: Asked) => {
    if (shows(asked)) page()?.webContents.send("app.wishes", { what: "seen", sessionId: asked.id });
  },
  "app.conversation": ({ since, ...asked }: Asked & { since?: number }) => (opened(asked), wish("conversation", { sessionId: asked.id, since })),
  "app.act": ({ act, about, ...asked }: Asked & { act: string; about?: unknown }) => (opened(asked), wish("act", { sessionId: asked.id, act, about })),
  "app.close": ({ device, ...asked }: Asked & { device: string }) => {
    if (shows(asked)) wish("close", { sessionId: asked.id, device }).catch(() => {});
  },
  /** Whatever else a page wants to know of the machine that such a session is on. */
  "app.far": ({ channel, data, ...asked }: Asked & { channel: string; data: object }) => (opened(asked), far.ask(asked.id, channel, data)),
  "app.write": (asked: Asked & { data: string }) => {
    if (shows(asked)) tell({ type: "write", id: asked.id, data: String(asked.data), screen: screenOf(asked.client) });
  },
  "app.resize": ({ cols, rows, ...asked }: Asked & { cols: number; rows: number }) => {
    if (shows(asked) && isSize(cols, 1000) && isSize(rows, 500)) tell({ type: "resize", id: asked.id, cols, rows, screen: screenOf(asked.client) });
  },
  /** A yes or no to what an agent there wants, see shared/tronCommand.cjs. */
  "app.commandAnswer": ({ client, id, n, answer }: Asked & CommandAnswer) => {
    if (shows({ id, client })) host.tell({ type: "command", step: "asks", id, n, answer });
  },
  "app.drawn": ({ at, ...asked }: Asked & { at: number | null }) => {
    if (!shows(asked)) return;
    if (at === null) rest(asked.id, screenOf(asked.client));
    else (isHere(asked.id) ? host : far).drawn(screenOf(asked.client), asked.id, at);
  },
  /** Its connection is gone for now, and it keeps what it has open. */
  "app.away": (client: string) => {
    for (const [id, screens] of watched) if (screens.has(screenOf(client))) rest(id, screenOf(client));
  },
};

/** While the web server runs, `tell` reaches it. Once it has stopped, no device shows a shell any more. */
function serveDevices(tell: typeof tellServer) {
  tellServer = tell;
  goesOn({ served: !!tell });
  if (tell) return;
  for (const [id, screens] of watched) for (const screen of screens) rest(id, screen);
  watched.clear();
  relayWhileWatched();
}

/** On a Mac the app goes on without its window, and has no terminals then. */
export function windowClosed() {
  named = [];
  goesOn({ works: false, asks: false });
  tellServer?.("app.sessionsChanged", []);
}

export function registerElsewhereHandlers(window: typeof page) {
  page = window;
  machines.onChange = () => {
    page()?.webContents.send("ssh.profilesChanged");
    tellServer?.("app.machinesChanged");
  };
  const watchNight = () => goesOn({ waits: Object.values(limits.agents.waiting()).some((until) => until - Date.now() < NIGHT_MS) });
  // The end of a limit comes closer while nothing changes.
  setInterval(watchNight, 10 * 60_000).unref();
  limits.onWaiting = (now) => {
    watchNight();
    page()?.webContents.send("terminal.waitingChanged", now);
    tellServer?.("app.waitingChanged", now);
  };
  limits.onWaiting(limits.agents.waiting());
  checks.onChange = (now) => {
    page()?.webContents.send("checks.changed", now);
    tellServer?.("app.followedChanged", now);
  };
  serveFromApp(answers, serveDevices);
  ipcMain.on("app.wishDone", (_event, { n, ...done }: { n: number } & Granted) => wishes.get(n)?.(done));
  ipcMain.on("app.conversationChanged", (_event, change: { id: string }) => watched.has(change.id) && tellServer?.("app.conversationChanged", change));
  far.changed = () => tellServer?.("app.sessionsChanged", open());
  host.onCommandEnded = far.onCommandEnded = (id, command) => tellServer?.("app.commandEnded", { id, command });
  onDevices.tell = (step, ask) => {
    if (!tellServer || !watched.has(ask.id)) return false;
    tellServer("app.command", { step, ask });
    return true;
  };
  // `isNew`: the page has just been loaded, and knows nothing of what it has told the devices before.
  ipcMain.on("app.names", (_event, { sessions, isNew, works, asks }: { sessions: unknown; isNew: boolean; works: boolean; asks: boolean }) => {
    goesOn({ works: works === true, asks: asks === true });
    named = (Array.isArray(sessions) ? sessions : [])
      .filter((one): one is Named => typeof one?.id === "string" && typeof one?.name === "string")
      .map(({ id, name, working, needsYou, asks, isNew: hasNews, machine, away, noShell, isFront, agent, from, attempt }) => ({
        id, name: name.slice(0, 200), working: working === true, needsYou: needsYou === true, ...(typeof asks === "string" && { asks: asks.slice(0, 600) }), ...(hasNews === true && { isNew: true }), ...(isFront === true && { isFront }), ...(typeof agent === "string" && { agent: agent.slice(0, 40) }),
        ...(attempt && { attempt: { id: String(attempt.id), of: String(attempt.of), side: Number(attempt.side), agent: String(attempt.agent).slice(0, 40), copy: String(attempt.copy).slice(0, 4_000), ...(attempt.toldAt && { toldAt: Number(attempt.toldAt) }), ...(attempt.doneAt && { doneAt: Number(attempt.doneAt) }), ...(attempt.isStuck === true && { isStuck: true }), ...(attempt.isCut === true && { isCut: true }) } }),
        ...(from && { from: { name: String(from.name).slice(0, 100), kind: String(from.kind) } }),
        ...(machine && { machine: { key: String(machine.key), name: String(machine.name).slice(0, 200), colour: String(machine.colour) } }),
        ...(typeof away === "string" && { away: away.slice(0, 400) }),
        ...(noShell && { noShell: { ...Object.fromEntries((["why", "text", "folder", "drive"] as const).flatMap((what) => (noShell[what] ? [[what, String(noShell[what]).slice(0, 1_000)]] : []))), ...(noShell.isClosed && { isClosed: true }) } }),
      }));
    tellServer?.("app.sessionsChanged", open());
    if (isNew) for (const id of watched.keys()) tellServer?.("app.conversationChanged", { id });
  });
}
