import { runningCommand, runningId } from "../../services/blocks";
import { nameFromCommand } from "../../utils/machines";
import type { Wait } from "../terminal/waiting";

interface Place {
  n: number;
  /** Null until its first command is allowed. */
  id: string | null;
}
type Open = Place & { id: string };

/** Where the agent has gone, and what goes on where it was. */
export interface Move {
  from: number;
  to: number;
  /** As far as the shell says. */
  running: string | null;
  /** The shell itself is gone there. */
  hasEnded: boolean;
  isNew: boolean;
}

/** A command that is over, by the number that it had while it ran. */
export interface Ended {
  id: string;
  code: number;
  output: string;
}

/** What the terminals of a session need from the page. */
export interface Means {
  /** Opens a terminal below the session, in its folder. Settles once the shell waits at its prompt. */
  open: (name: string) => Promise<string>;
  /** Whether that works without asking anybody for a password. */
  canOpen: () => Promise<boolean>;
  rename: (id: string, name: string) => void;
  close: (id: string) => void;
  isThere: (id: string) => boolean;
  /** Its shell has ended, and what it showed is still there. */
  hasEnded: (id: string) => boolean;
  /** Somebody looks at it now. */
  isInFront: (id: string) => boolean;
  /** Whether a shell waits at its prompt. Null when it does not say. */
  waits: (id: string) => Promise<boolean | null>;
  /** What the program in front waits for. */
  asks: (id: string) => Wait | null;
  /** The last command that has ended, as far as the shell says. */
  last: (id: string) => Ended | null;
  read: (id: string, lines: number) => Promise<string>;
}

const NAME = "Agent’s terminal";
const nameOf = (command: string) => nameFromCommand(command) ?? command.trim().split("\n")[0];
const NEWS_LINES = 20;
/** Without the brackets that keep its `exit` from the shell, see `sparingShell`. */
const plain = (command: string) => command.trim().replace(/\s+/g, " ").replace(/^(?:true && )?\((.*?) ?\)$/, "$1");
const isSameCommand = (one: string, other: string) => plain(one) === plain(other);

/**
 * Where the agent works: in the terminal of its session, and beside it while something goes on there that nobody has
 * asked to end, such as a dev server.
 */
export class AgentTerminals {
  #places: Place[];
  #here: Place;
  #means: Means;
  #isWorking = false;
  #failed = false;
  /** What each of the others showed when the agent last saw it. */
  #seen = new Map<number, string>();

  constructor(sessionId: string, means: Means) {
    this.#here = { n: 1, id: sessionId };
    this.#places = [this.#here];
    this.#means = means;
  }

  /** The number of the one it works in. The terminal of the session is 1. */
  get number() {
    return this.#here.n;
  }
  /** Null while it has yet to open. */
  get id() {
    return this.#here.id;
  }
  /** What goes on in there, as far as the shell says. */
  get running() {
    return this.#here.id && runningCommand(this.#here.id);
  }

  get runningId() {
    return this.#here.id && runningId(this.#here.id);
  }
  get asks() {
    return this.#here.id && this.#means.asks(this.#here.id);
  }
  get last() {
    return this.#here.id && this.#means.last(this.#here.id);
  }

  #open = () => this.#places.filter(({ id }) => id !== null && this.#means.isThere(id)) as Open[];
  #others = () => this.#open().filter((place) => place !== this.#here);
  find = (n: number) => this.#open().find((place) => place.n === n)?.id ?? null;

  /** What to call one, when there are several. */
  nameOf(n = this.number) {
    if (this.#places.length < 2) return undefined;
    const running = runningCommand(this.find(n) ?? "");
    return running ? nameOf(running) : n === 1 ? "the first terminal" : NAME;
  }

  /** A new request starts in the terminal of the session. What earlier ones have left running stays known. */
  begin() {
    this.#here = this.#places[0];
    this.#places = [this.#here, ...this.#others()];
    this.#isWorking = true;
    this.#failed = false;
    this.#seen.clear();
  }

  waits = async () => {
    const { id } = this.#here;
    if (id === null) return true;
    return this.#means.hasEnded(id) ? false : this.#means.waits(id);
  };

  /**
   * Leaves alone what goes on here, and goes where `command` can run. Null when nothing is known to go on, when it is
   * that command itself, which starts again then, and where no other terminal is to be had.
   */
  async stepAside(command: string): Promise<Move | null> {
    const from = this.#here;
    if (from.id === null || (await this.waits()) !== false) return null;
    const hasEnded = this.#means.hasEnded(from.id);
    const running = hasEnded ? null : this.running;
    if (running && isSameCommand(running, command)) return null;
    let to: Place | undefined;
    for (const place of this.#others()) if (!to && !this.#means.hasEnded(place.id) && (await this.#means.waits(place.id))) to = place;
    const isNew = !to;
    if (!to) {
      if (this.#failed || !(await this.#means.canOpen())) return null;
      to = { n: this.#places.at(-1)!.n + 1, id: null };
      this.#places.push(to);
    }
    this.#seen.set(from.n, (await this.#means.read(from.id, NEWS_LINES)).trim());
    this.#here = to;
    return { from: from.n, to: to.n, running, isNew, hasEnded };
  }

  /** The terminal for the next command, opened if need be. One beside the session is called after `lasting`, what goes on in it. */
  async ready(lasting?: string): Promise<string> {
    const here = this.#here;
    try {
      if (here.id === null || (here.n > 1 && !this.#means.isThere(here.id))) here.id = await this.#means.open(lasting ? nameOf(lasting) : NAME);
      else if (lasting && here.n > 1) this.#means.rename(here.id, nameOf(lasting));
      return here.id;
    } catch (error) {
      this.#places = this.#places.filter((place) => place !== here);
      this.#here = this.#places[0];
      this.#failed = true;
      throw error;
    }
  }

  read = async (lines: number, n = this.number) => {
    const id = this.find(n);
    return id ? this.#means.read(id, lines) : "";
  };

  /** Each of the others in a line. */
  list = () => this.#others().map(({ n, id }) => `Terminal ${n}: ${runningCommand(id) ?? "nothing runs there"}`);

  /** What the others have printed since the agent last saw them. */
  async news(): Promise<string> {
    const parts: string[] = [];
    for (const { n, id } of this.#others()) {
      const text = (await this.#means.read(id, NEWS_LINES)).trim();
      if (text === this.#seen.get(n)) continue;
      this.#seen.set(n, text);
      const running = runningCommand(id);
      parts.push(`[New in terminal ${n}, where ${running ? `\`${running}\` goes on` : "nothing runs any more"}]\n${text}`);
    }
    return parts.join("\n\n");
  }

  /** The request is done. Terminals beside the session go when nothing runs in them and nobody looks. */
  async end() {
    this.#isWorking = false;
    for (const { n, id } of this.#open()) {
      if (n === 1 || this.#means.isInFront(id) || !(this.#means.hasEnded(id) || (await this.#means.waits(id)))) continue;
      if (this.#isWorking) return;
      this.#places = this.#places.filter((place) => place.id !== id);
      this.#means.close(id);
    }
  }
}
