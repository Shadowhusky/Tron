import { MessageChannelMain, utilityProcess, type MessagePortMain, type UtilityProcess, type WebContents } from "electron";
import path from "path";
import type { Ended } from "../../shared/programSays.cjs";
import type { CommandAnswer, CommandAsk, CommandGone, Step } from "../../shared/tronCommand.cjs";
import type { Calls } from "../ptyThread";
import { pageOwner } from "./pageOwner";

export interface ShellSpec {
  sessionId: string;
  shell: string;
  args: string[];
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
  /** Whether the shell says at its prompt which folder it is in. */
  tells?: boolean;
  /** The closed session that this one takes the place of. */
  of?: string;
  /** Whether the program that ran there comes back. */
  comesBack: boolean;
}

/** `screen` names who typed or wants the size, for the size follows the screen that was used last. */
export type Order =
  | { type: "write"; id: string; data: string; screen?: string }
  | { type: "resize"; id: string; cols: number; rows: number; screen?: string }
  | { type: "left"; id: string; screen: string }
  | { type: "close"; id: string }
  | ({ type: "command"; step: Step } & CommandAnswer);

/** What a screen hears of a session. */
export type Heard = { type: string; id: string; data?: string; at?: number; cols?: number; rows?: number; exitCode?: number; n?: number; answer?: unknown };

type Answer = { resolve(value: unknown): void; reject(error: Error): void };
type Told =
  | { type: "answer"; n: number; value?: unknown; error?: string }
  | { type: "ended"; id: string }
  | { type: "commandEnded"; id: string; command: Ended }
  | { type: "command"; step: Step | "gone"; ask: CommandAsk | CommandGone };

/** A host that ends this soon after its start is started again only after a pause. */
const SHORT_LIFE_MS = 10_000;
const PAUSE_MS = 5_000;
const CLOSING_MS = 5_000;

/**
 * This computer's shells run in a process of their own. What they print goes from there straight to the pages through
 * a port, so it never waits for the main process, and a crash there never takes the window down.
 */
export class ShellHost {
  /** Sessions that run in the host. */
  readonly sessions = new Set<string>();
  /** A command that took long is over. */
  onCommandEnded: (sessionId: string, command: Ended) => void = () => {};
  /** Something of the `tron` command for the pages, see shared/tronCommand.cjs. */
  onCommand: (step: Step | "gone", ask: CommandAsk | CommandGone) => void = () => {};
  private child: UtilityProcess | null = null;
  private startedAt = 0;
  private closing = false;
  private asked = 0;
  private answers = new Map<number, Answer>();
  /** The port of each page, named for the page and the time it was given. */
  private pages = new Map<string, { page: WebContents; screen: string }>();
  private given = 0;
  /** Screens in the main process, for devices that show sessions elsewhere. Each port is named anew, like a page's. */
  private watchers = new Map<string, { hear: (message: unknown) => void; port?: MessagePortMain; as?: string }>();
  private folder: () => string;
  private onEnded: (sessionIds: string[]) => void;

  /** `folder` holds the histories. `onEnded` hears of the sessions that ended with the host. */
  constructor(folder: () => string, onEnded: (sessionIds: string[]) => void) {
    this.folder = folder;
    this.onEnded = onEnded;
  }

  get running() {
    return this.child !== null;
  }

  call<K extends keyof Calls>(method: K, ...args: Parameters<Calls[K]>): Promise<Awaited<ReturnType<Calls[K]>>> {
    if (this.closing && !this.child) return Promise.reject(new Error("Tron is quitting"));
    const child = this.start();
    const n = ++this.asked;
    return new Promise((resolve, reject) => {
      this.answers.set(n, { resolve: resolve as (value: unknown) => void, reject });
      child.postMessage({ type: "call", n, method, args });
    });
  }

  tell(order: Order) {
    this.child?.postMessage(order);
  }

  /** Gives a page its own port to the shells. A page that asks again, after a reload, gets a new one. */
  connect(page: WebContents) {
    const owner = pageOwner(page, this.leave);
    this.leave(owner);
    if (!this.closing) this.givePort(owner, page, this.start());
  }

  /** One more screen, in this process: `hear` gets what a page gets. Says what a page says through `post`. */
  watch(screen: string, hear: (message: unknown) => void) {
    const known = this.watchers.get(screen);
    if (known) return void (known.hear = hear);
    this.watchers.set(screen, { hear });
    if (this.child) this.giveWatcher(screen, this.child);
  }

  /** Whether there was a port to say it through. */
  post(screen: string, message: object) {
    const port = this.watchers.get(screen)?.port;
    port?.postMessage(message);
    return !!port;
  }

  unwatch(screen: string) {
    const watcher = this.watchers.get(screen);
    if (!watcher) return;
    this.watchers.delete(screen);
    watcher.port?.close();
    if (watcher.as) this.child?.postMessage({ type: "forget", screen: watcher.as });
  }

  /** What a screen without a port of its own has drawn, or with `null` that it does not show the session now. */
  drawn(screen: string, id: string, at: number | null) {
    this.child?.postMessage({ type: "terminal.drawn", screen, id, at });
  }

  /** Ends every shell. Their histories are written before the answer comes. */
  closeAll(): Promise<void> {
    this.sessions.clear();
    return this.child ? this.call("closeAll") : Promise.resolve();
  }

  /** For the end of the app: waits a moment for the histories, then ends the host. */
  async quit() {
    this.closing = true;
    await Promise.race([this.closeAll().catch(() => {}), new Promise((resolve) => setTimeout(resolve, CLOSING_MS))]);
    this.child?.kill();
  }

  private givePort(owner: string, page: WebContents, child: UtilityProcess) {
    const screen = `${owner}-${++this.given}`;
    this.pages.set(owner, { page, screen });
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage({ type: "screen", screen }, [port1]);
    page.postMessage("terminal.port", null, [port2]);
  }

  private giveWatcher(screen: string, child: UtilityProcess) {
    const watcher = this.watchers.get(screen)!;
    const { port1, port2 } = new MessageChannelMain();
    watcher.as = `${screen}-${++this.given}`;
    child.postMessage({ type: "screen", screen: watcher.as }, [port1]);
    port2.on("message", ({ data }) => this.watchers.get(screen)?.hear(data));
    port2.start();
    watcher.port = port2;
  }

  private leave = (owner: string) => {
    const known = this.pages.get(owner);
    if (!known) return;
    this.pages.delete(owner);
    this.child?.postMessage({ type: "forget", screen: known.screen });
  };

  private start(): UtilityProcess {
    if (this.child) return this.child;
    const child = utilityProcess.fork(path.join(__dirname, "../ptyHost.js"), [], { serviceName: "Tron shells" });
    this.child = child;
    this.startedAt = Date.now();
    child.postMessage({ type: "start", folder: this.folder() });
    child.on("message", (told: Told) => this.heard(told));
    child.once("exit", () => this.ended(child));
    // Pages that knew an earlier host.
    for (const [owner, { page }] of [...this.pages]) if (!page.isDestroyed()) this.givePort(owner, page, child);
    for (const screen of this.watchers.keys()) this.giveWatcher(screen, child);
    return child;
  }

  private heard(heard: Told) {
    if (heard.type === "ended") return void this.sessions.delete(heard.id);
    if (heard.type === "commandEnded") return this.onCommandEnded(heard.id, heard.command);
    if (heard.type === "command") return this.onCommand(heard.step, heard.ask);
    const answer = this.answers.get(heard.n);
    this.answers.delete(heard.n);
    if (heard.error === undefined) answer?.resolve(heard.value);
    else answer?.reject(new Error(heard.error));
  }

  private ended(child: UtilityProcess) {
    if (this.child !== child) return;
    this.child = null;
    for (const { reject } of this.answers.values()) reject(new Error("The shells' process has ended"));
    this.answers.clear();
    const ended = [...this.sessions];
    this.sessions.clear();
    if (ended.length) this.onEnded(ended);
    for (const watcher of this.watchers.values()) {
      watcher.port = undefined;
      for (const id of ended) watcher.hear({ type: "exit", id, exitCode: 0 });
    }
    if (this.closing) return;
    // A new host, ready for new shells.
    setTimeout(() => {
      if (!this.child && !this.closing && this.pages.size) this.start();
    }, Date.now() - this.startedAt < SHORT_LIFE_MS ? PAUSE_MS : 0);
  }
}
