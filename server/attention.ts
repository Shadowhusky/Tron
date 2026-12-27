// Notices when an agent begins to wait for somebody, and when it or a long command has finished. What is over in a
// moment, like an answer that a rule gives, is nothing to call anybody for.
import path from "path";
import type { Followed } from "../shared/checks.cjs";
import type { Ended } from "../shared/programSays.cjs";

export interface Session {
  id: string;
  name: string;
  working: boolean;
  needsYou: boolean;
  /** What for, as far as that is known. */
  asks?: string;
}
export interface Event extends Pick<Session, "id" | "name" | "asks"> {
  what: "needs" | "finished";
  command?: Ended;
  /** The last words of an agent that has finished, or how checks went. */
  says?: string;
}
/** `here`: somebody was there a moment ago, and may have seen it. */
export type Told = "told" | "seen" | "here";

/** An agent stops between two steps for a second or two. */
const SETTLED = 3_000;
/** Whoever asks for something that takes no longer than this is still there. */
const WORTH = 10_000;
/** Somebody is at the computer. As long as nobody answers, it is worth another look. */
const LATER = 15_000;
/** Whoever has not touched anything for so long is not there. */
export const LEFT = 60_000;
/** Checks that were through before anybody looked are only news right after the push. */
const JUST = 60_000;

/** Without the ends of lines, which move with the width of a terminal. */
const letters = (text = "") => text.replace(/\s+/g, "");
const later = (run: () => unknown, wait: number) => setTimeout(run, wait).unref();

interface Known {
  name: string;
  working: boolean;
  needsYou: boolean;
  asks?: string;
  /** When it began to work. */
  since: number;
  timer?: NodeJS.Timeout;
}

export class Attention {
  #known = new Map<string, Known>();
  /** What was pushed, and whether there is something to say about it already. */
  #pushed = new Map<string, boolean>();
  #tell: (event: Event) => Promise<Told>;

  constructor(tell: (event: Event) => Promise<Told>) {
    this.#tell = tell;
  }

  /** All sessions of one kind, as they are now. `mine` tells which of the known ones are of that kind. */
  hearAll(sessions: Session[], mine: (id: string) => boolean = () => true) {
    const ids = new Set(sessions.map(({ id }) => id));
    for (const id of [...this.#known.keys()]) if (mine(id) && !ids.has(id)) this.forget(id);
    sessions.forEach((session) => this.hear(session));
  }

  hear({ id, name, working, needsYou, asks }: Session) {
    const before = this.#known.get(id);
    const isSame = before && before.working === working && before.needsYou === needsYou;
    // The next question can follow at once, and then it never stopped asking.
    if (isSame && (!needsYou || letters(before.asks) === letters(asks))) return void Object.assign(before, { name, asks });
    clearTimeout(before?.timer);
    const goesOn = before?.working || before?.needsYou;
    const now: Known = { name, working, needsYou, asks, since: goesOn ? before!.since : Date.now() };
    this.#known.set(id, now);
    // What was so before anybody looked is no news.
    if (!before) return;
    if (needsYou) this.#ask(now, id);
    else if (!working && goesOn && Date.now() - now.since >= WORTH) now.timer = later(() => this.#say({ id, name: now.name, what: "finished" }), SETTLED);
  }

  /** A long command is over. An agent tells itself about what it has run. */
  ran(id: string, command: Ended) {
    const known = this.#known.get(id);
    if (!known?.working && !known?.needsYou) void this.#say({ id, name: command.command, what: "finished", command });
  }

  /** What is followed on GitHub. The first check that fails is worth a call, or that all is well in the end. */
  checked(now: Followed[]) {
    const before = this.#pushed;
    this.#pushed = new Map();
    for (const { sessionId: id, top, branch, sha, since, failed, isOver, says } of now) {
      const key = `${id} ${branch} ${sha}`;
      const hasNews = failed.length > 0 || isOver;
      const isNew = before.has(key) ? !before.get(key) : Date.now() - since < JUST;
      if (hasNews && isNew) void this.#say({ id, name: this.#known.get(id)?.name || path.basename(top), what: "finished", says });
      this.#pushed.set(key, hasNews);
    }
  }

  /** The agent is gone, and the prompt is back. */
  ended(id: string) {
    const known = this.#known.get(id);
    if (known) this.hear({ id, name: known.name, working: false, needsYou: false });
  }

  forget(id: string) {
    clearTimeout(this.#known.get(id)?.timer);
    this.#known.delete(id);
  }

  /** The sessions in which an agent waits. */
  waiting() {
    return [...this.#known].filter(([, { needsYou }]) => needsYou).map(([id]) => id);
  }

  /** Until somebody has answered, or was called. */
  #ask(state: Known, id: string, wait = SETTLED) {
    state.timer = later(async () => {
      const told = await this.#tell({ id, name: state.name, asks: state.asks, what: "needs" }).catch(() => "told");
      if (told !== "told" && this.#known.get(id) === state) this.#ask(state, id, LATER);
    }, wait);
  }

  /** Somebody who left just before has not seen it. When nobody has touched anything since, that is clear. */
  async #say(event: Event, isLast = false) {
    const told = await this.#tell(event).catch(() => "told");
    if (told === "here" && !isLast) later(() => this.#say(event, true), LEFT + 1_000);
  }
}
