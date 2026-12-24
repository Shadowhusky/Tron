// Notices when an agent begins to wait for somebody, and when it has finished something. What is over in a moment, like
// an answer that a rule gives, is nothing to call anybody for.

export interface Session {
  id: string;
  name: string;
  working: boolean;
  needsYou: boolean;
}
export interface Event extends Pick<Session, "id" | "name"> {
  what: "needs" | "finished";
}

/** An agent stops between two steps for a second or two. */
const SETTLED = 3_000;
/** Whoever asks for something that takes no longer than this is still there. */
const WORTH = 10_000;
/** Somebody is at the computer. As long as nobody answers, it is worth another look. */
const LATER = 15_000;

interface Known {
  name: string;
  working: boolean;
  needsYou: boolean;
  /** When it began to work. */
  since: number;
  timer?: NodeJS.Timeout;
}

/** `tell` answers false when somebody is there and sees it without a call. */
export class Attention {
  #known = new Map<string, Known>();
  #tell: (event: Event) => Promise<boolean>;

  constructor(tell: (event: Event) => Promise<boolean>) {
    this.#tell = tell;
  }

  /** All sessions of one kind, as they are now. `mine` tells which of the known ones are of that kind. */
  hearAll(sessions: Session[], mine: (id: string) => boolean = () => true) {
    const ids = new Set(sessions.map(({ id }) => id));
    for (const id of [...this.#known.keys()]) if (mine(id) && !ids.has(id)) this.forget(id);
    sessions.forEach((session) => this.hear(session));
  }

  hear({ id, name, working, needsYou }: Session) {
    const before = this.#known.get(id);
    if (before && before.working === working && before.needsYou === needsYou) return void (before.name = name);
    clearTimeout(before?.timer);
    const goesOn = before?.working || before?.needsYou;
    const now: Known = { name, working, needsYou, since: goesOn ? before!.since : Date.now() };
    this.#known.set(id, now);
    // What was so before anybody looked is no news.
    if (!before) return;
    if (needsYou) this.#soon(now, id, "needs");
    else if (!working && goesOn && Date.now() - now.since >= WORTH) this.#soon(now, id, "finished");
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

  #soon(state: Known, id: string, what: Event["what"], wait = SETTLED) {
    state.timer = setTimeout(async () => {
      const wasTold = await this.#tell({ id, name: state.name, what }).catch(() => true);
      if (!wasTold && what === "needs" && this.#known.get(id) === state) this.#soon(state, id, what, LATER);
    }, wait);
    state.timer.unref?.();
  }
}
