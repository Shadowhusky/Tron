// Which command runs in a terminal, and what its program says about itself, with its title and with reports (OSC 7501).
// All of that is said once. A page that opens the terminal later gets what still holds with the history.

const SAYS = /\x1b(?:\](0|2|133|1337|7501);([^\x07\x1b]*)(?:\x07|\x1b\\)|c)/g;
/** An agent's title begins with a sign that tells whether it works, see `titleActivity` in agentStatusDisplay.ts. */
const SIGN = /^[✳✢✶✻✽·◐◑◒◓⠀-⣿]\s/;
const WORKS = /^[◐◑◒◓⠀-⣿]\s/;
const LONGEST = 4096;
const MOST = 64;
/** Nobody waits beside a command that takes longer. The app tells about the same ones, see `blocks.ts`. */
const LONG_MS = 15_000;
/** A program that ends so soon after a key was ended with it, like `vim` or a shell over SSH. */
const BY_HAND_MS = 2_000;
/** A terminal says such things by itself: what it is, where the cursor stands, whether it has the focus. */
const ANSWER = /^\x1b(?:\[[?>\d;]*[cnRtuIOy]|[\]P])/;
const isAnswer = (data) => ANSWER.test(data);
/** Keys for a menu are none, also when they are its numbers. */
const isText = (data) => !/^\d$/.test(data) && /[^\x00-\x20\x7f]/.test(data.replace(/\x1b(?:\[[\d;?<]*[A-Za-z~]|O[A-Z]|[^])/g, ""));
/** Sends a line, or takes it away. */
const ENDS_LINE = /[\r\x03\x04\x15]$/;
/** Ended with ⌃C, here and on Windows. */
const STOPPED = new Set([130, -1073741510, 3221225786]);

function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

class ProgramSays {
  /** The mark that the shell has printed at its start, and when that was. */
  #command = null;
  #started = 0;
  #ended = null;
  #last = null;
  #typedAt = 0;
  #wroteAt = 0;
  #isBegun = false;
  #isAgents = false;
  #isAgentsTurn = false;
  /** The last one with a sign, and what followed without one. */
  #titles = [];
  #reports = new Map();

  /** Gets only what is complete, see `SessionHistory.add`. Tells whether something was said. */
  hear(text) {
    if (!text.includes("\x1b]") && !text.includes("\x1bc")) return false;
    let isNews = false;
    for (const [all, kind, words] of text.matchAll(SAYS)) {
      isNews = true;
      if (all === "\x1bc") this.#reports.clear();
      else if (kind === "7501") this.#report(words);
      else if (kind === "0" || kind === "2") this.#title(words);
      else if (words.startsWith("TronBlockStart;")) this.#start(words);
      else if (words.startsWith("TronBlockEnd;")) this.#end(words);
      else if (kind === "133" ? words[0] === "A" : words === "TronPrompt") this.#forget();
    }
    return isNews;
  }

  /** Somebody types, or answers a program. */
  typed(data = "") {
    if (isAnswer(data)) return;
    this.#typedAt = Date.now();
    if (isText(data)) this.#wroteAt = this.#typedAt;
    this.#isBegun = !ENDS_LINE.test(data) && (this.#isBegun || isText(data));
    if (data.includes("\r")) this.#isAgentsTurn = false;
  }

  /** The next command is an agent's, which says itself when it is done. */
  agentTypes() {
    this.#isAgents = this.#isAgentsTurn = true;
  }

  /** An agent has sent the last command here, and nobody has pressed Return since. No output can change that. */
  get isAgentsTurn() {
    return this.#isAgentsTurn;
  }

  /** The long command that has just ended by itself, once, or null. */
  takeEnded() {
    const ended = this.#ended;
    this.#ended = null;
    return ended;
  }

  get typedAt() {
    return this.#typedAt;
  }

  /** When something was typed last, or a command began. Tron types some of them itself. */
  get busyAt() {
    return Math.max(this.#typedAt, this.#command?.at ?? 0);
  }

  /** When somebody has typed a text there last. */
  get wroteAt() {
    return this.#wroteAt;
  }

  /** Somebody has begun a line and has not sent it. Whatever is typed now would become a part of it. */
  get isBegun() {
    return this.#isBegun;
  }

  /** What runs, as it was typed, since when, and whether an agent has typed it. Null at the prompt. */
  get running() {
    return this.#command && { command: decoded(this.#command.mark.split(";")[3] ?? ""), at: this.#command.at, isAgents: this.#command.isAgents };
  }

  /** How many commands have begun. One can be over before anybody has looked. */
  get started() {
    return this.#started;
  }

  /** The command that ended last, how, and after how long. */
  get last() {
    return this.#last;
  }

  /** What still holds, for a page that comes later (`recallSaid`), or null. */
  get said() {
    if (!this.#command && !this.#titles.length && !this.#reports.size) return null;
    const command = this.#command && { mark: this.#command.mark, ms: Date.now() - this.#command.at };
    return encodeURIComponent(JSON.stringify({ command, titles: this.#titles, reports: [...this.#reports.values()] }));
  }

  /** What an agent does and is called, for whoever is not looking. Null where none has said anything. */
  get agent() {
    const states = [...this.#reports.values()].map((report) => /(?:^|:)state=([a-z]+)/.exec(report)[1]);
    if (!states.length && !this.#titles.length) return null;
    const needsYou = states.includes("blocked");
    const own = /(?:^|:)state=([a-z]+)/.exec(this.#reports.get("") ?? "")?.[1];
    const working = !needsYou && (states.length ? (own ? own === "working" : states.includes("working")) : WORKS.test(this.#titles.at(-1)));
    return { working, needsYou, title: (this.#titles.at(-1) ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim() };
  }

  /** The same for the end of a history. A terminal shows nothing of it. */
  note() {
    const { said } = this;
    return said ? `\x1b]1337;TronSays;${said}\x07` : "";
  }

  #start(mark) {
    this.#started++;
    this.#command = { mark, at: Date.now(), isAgents: this.#isAgents };
    this.#isAgents = false;
  }

  #end(mark) {
    const { mark: start, at, isAgents } = this.#command ?? { isAgents: true };
    this.#forget();
    const ms = Date.now() - at;
    const code = Number(mark.split(";")[3]);
    if (start) this.#last = { command: decoded(start.split(";")[3] ?? ""), code, ms };
    if (isAgents || ms < LONG_MS || STOPPED.has(code) || Date.now() - this.#typedAt < BY_HAND_MS) return;
    this.#ended = { command: decoded(start.split(";")[3] ?? ""), code, ms };
  }

  /** The prompt is back. */
  #forget() {
    this.#command = null;
    this.#titles = [];
    this.#reports.clear();
  }

  #title(title) {
    if (!title.trim()) this.#titles = [];
    else if (SIGN.test(title)) this.#titles = [title];
    else if (this.#titles.length || this.#reports.size) this.#titles = [...this.#titles.slice(0, 1), title];
  }

  #report(report) {
    const state = /(?:^|:)state=([a-z]+)/.exec(report)?.[1];
    if (!state || report.length > LONGEST) return;
    const id = /(?:^|:)id=([^:]*)/.exec(report)?.[1] ?? "";
    if (state === "clear") {
      for (const one of [...this.#reports.keys()]) if (!id || one === id || one.startsWith(`${id}/`)) this.#reports.delete(one);
      return;
    }
    this.#reports.delete(id);
    this.#reports.set(id, report);
    if (this.#reports.size > MOST) this.#reports.delete(this.#reports.keys().next().value);
  }
}

module.exports = { ProgramSays, isAnswer };
