// Sessions of this computer, elsewhere: devices signed in to the web server open the app's terminals. The same shell,
// not a copy: each device is one more screen of it at the shells' host, relayed by this process to the server.
import { ipcMain, powerMonitor } from "electron";
import { keyFor, lentModels } from "../../shared/lent.cjs";
import { readSettings } from "./config";
import type { CommandAnswer } from "../../shared/tronCommand.cjs";
import { ELSEWHERE } from "./sizes";
import { host, onDevices } from "./terminal";
import { serveFromApp } from "./web-server";

type Heard = { type: string; id: string; data?: string; at?: number; exitCode?: number; n?: number; answer?: unknown };
type Named = { id: string; name: string; working: boolean; needsYou: boolean };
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

const open = () => named && named.filter(({ id }) => host.sessions.has(id));

function heard(message: Heard) {
  if (message.type === "asked") {
    questions.get(message.n!)?.(message.answer ?? null);
    questions.delete(message.n!);
  } else if (!watched.has(message.id)) {
    return;
  } else if (message.type === "data") {
    tellServer?.("app.output", { id: message.id, data: message.data, at: message.at });
  } else if (message.type === "exit") {
    watched.delete(message.id);
    relayWhileWatched();
    tellServer?.("app.exit", { id: message.id, exitCode: message.exitCode });
  }
}

function relayWhileWatched() {
  if (watched.size) host.watch(RELAY, heard as (message: unknown) => void);
  else host.unwatch(RELAY);
}

function attach({ id, client }: Asked) {
  if (!host.sessions.has(id)) throw new Error("That terminal is closed in the app.");
  watched.set(id, (watched.get(id) ?? new Set()).add(screenOf(client)));
  relayWhileWatched();
}

/** Nobody sees it there now: no shell waits for it, and its size counts no more. */
const rest = (id: string, screen: string) => host.tell({ type: "left", id, screen });

function detach({ id, client }: Asked) {
  const screens = watched.get(id);
  if (!screens?.delete(screenOf(client))) return;
  rest(id, screenOf(client));
  if (!screens.size) watched.delete(id);
  relayWhileWatched();
}

/** Asked at the screen, the answer comes after the output that is still on its way: nothing arrives twice. */
function ask(type: "terminal.getHistory" | "terminal.getPicture", id: string, above?: number): Promise<unknown> {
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
const shows = ({ id, client }: Asked) => !!watched.get(id)?.has(screenOf(client));
function opened(asked: Asked) {
  if (!shows(asked)) throw new Error("Open that terminal first.");
}

/** After so many seconds without a key or the mouse somebody has left the computer. */
const LEFT = 60;

const answers = {
  /** Then a notice there is enough, and no phone has to ring. */
  "app.isSomebodyHere": () => !process.env.TRON_TEST_AWAY && powerMonitor.getSystemIdleState(LEFT) === "active",
  "app.models": async () => lentModels(await readSettings()),
  /** Only the web server asks this, and it says where the request goes. */
  "app.key": async ({ provider, origin }: { provider: string; origin: string }) => keyFor(await readSettings(), provider, origin),
  "app.sessions": open,
  "app.attach": attach,
  "app.detach": detach,
  "app.history": (asked: Asked) => (opened(asked), ask("terminal.getHistory", asked.id)),
  "app.picture": (asked: Asked & { above?: number }) => (opened(asked), ask("terminal.getPicture", asked.id, asked.above)),
  "app.missed": (asked: Asked & { at: number | null }) => (opened(asked), host.call("missed", asked.id, asked.at)),
  "app.readHistory": (asked: Asked & { lines?: number }) => (opened(asked), host.call("readHistory", asked.id, asked.lines)),
  "app.cwd": (asked: Asked) => (opened(asked), host.call("cwd", asked.id)),
  "app.foreground": (asked: Asked) => (opened(asked), host.call("foreground", asked.id)),
  "app.atPrompt": (asked: Asked) => (opened(asked), host.call("atPrompt", asked.id)),
  "app.run": (asked: Asked & { command: string }) => (opened(asked), host.call("run", asked.id, String(asked.command))),
  "app.write": (asked: Asked & { data: string }) => {
    if (shows(asked)) host.tell({ type: "write", id: asked.id, data: String(asked.data), screen: screenOf(asked.client) });
  },
  "app.resize": ({ cols, rows, ...asked }: Asked & { cols: number; rows: number }) => {
    if (shows(asked) && isSize(cols, 1000) && isSize(rows, 500)) host.tell({ type: "resize", id: asked.id, cols, rows, screen: screenOf(asked.client) });
  },
  /** A yes or no to what an agent there wants, see shared/tronCommand.cjs. */
  "app.commandAnswer": ({ client, id, n, answer }: Asked & CommandAnswer) => {
    if (shows({ id, client })) host.tell({ type: "command", step: "asks", id, n, answer });
  },
  "app.drawn": ({ at, ...asked }: Asked & { at: number | null }) => {
    if (!shows(asked)) return;
    if (at === null) rest(asked.id, screenOf(asked.client));
    else host.drawn(screenOf(asked.client), asked.id, at);
  },
  /** Its connection is gone for now, and it keeps what it has open. */
  "app.away": (client: string) => {
    for (const [id, screens] of watched) if (screens.has(screenOf(client))) rest(id, screenOf(client));
  },
};

/** While the web server runs, `tell` reaches it. Once it has stopped, no device shows a shell any more. */
function serveDevices(tell: typeof tellServer) {
  tellServer = tell;
  if (tell) return;
  for (const [id, screens] of watched) for (const screen of screens) rest(id, screen);
  watched.clear();
  relayWhileWatched();
}

export function registerElsewhereHandlers() {
  serveFromApp(answers, serveDevices);
  host.onCommandEnded = (id, command) => tellServer?.("app.commandEnded", { id, command });
  onDevices.tell = (step, ask) => {
    if (!tellServer || !watched.has(ask.id)) return false;
    tellServer("app.command", { step, ask });
    return true;
  };
  ipcMain.on("app.names", (_event, names: unknown) => {
    named = (Array.isArray(names) ? names : [])
      .filter((one): one is Named => typeof one?.id === "string" && typeof one?.name === "string")
      .map(({ id, name, working, needsYou }) => ({ id, name: name.slice(0, 200), working: working === true, needsYou: needsYou === true }));
    tellServer?.("app.sessionsChanged", open());
  });
}
