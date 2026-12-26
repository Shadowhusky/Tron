// An agent in a terminal that has reached a limit of its plan goes on by itself when that is over, if somebody wants
// that. It is kept with its conversation and not with its session, so it also happens after a restart of Tron.
const { readJson, Writer } = require("./files.cjs");

const WORDS = "continue";
const ESCAPE = "\x1b";
/** A limit is over a moment later than it says. */
const AFTER_MS = 10_000;
/** Then nobody waits for it any more. */
const TOO_LATE_MS = 12 * 60 * 60_000;
/** The agent may still be on its way back, or the computer was asleep. */
const LOOK_MS = 60_000;
/** A menu of the agent closes, and then it reads again. */
const CLOSES_MS = 400;
/** So long it takes at most until a request stands in the file of the agent. */
const TAKES_MS = 12_000;
const ASKS_AGAIN_MS = 500;
const TRIES = 2;
/** By then the service has said whether the limit still holds. If it does, for some hours, it is waited for again. */
const SETTLES_MS = 20_000;
const HOURS_MS = 6 * 60 * 60_000;
const MOST_ROUNDS = 3;

/**
 * Claude Code goes on by itself after most limits that end within a day, as long as it stays open. It says so below its
 * conversation: "Continuing automatically at 3:45pm · esc to cancel". Then there is nothing to do, and Escape would end that.
 */
const BY_ITSELF = /\bContinuing (?:automatically at|shortly)\b/;
/** It says so a moment after it has written down the limit. */
const SAYS_MS = 1_200;
/** So long afterwards it may still be about to. */
const ABOUT_TO_MS = 5 * 60_000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const KINDS = { 300: "five_hour", 10080: "seven_day" };
/** The limit that a conversation ends with. What an agent notes only for itself can stand behind it. */
function limitIn(said) {
  const { limit } = said.findLast(({ limit, holds, note }) => limit || (!holds && note !== "wakes" && note !== "over")) ?? {};
  if (!limit || limit.until) return limit ?? null;
  // Codex tells the end of it only with its numbers.
  const full = said.findLast(({ holds }) => holds?.limits)?.holds.limits.filter(({ used }) => used >= 100) ?? [];
  const last = full.sort((one, other) => other.until - one.until)[0];
  return last ? { ...limit, kind: KINDS[last.minutes] ?? limit.kind, until: last.until } : null;
}

class GoesOn {
  #file;
  #said;
  #wroteAt;
  #type;
  #tell;
  #after;
  #settles;
  #kept = null;
  #writer = null;
  #timers = new Map();
  #openIn;
  #shows;
  #isOver = false;
  /** Those that go on by themselves, by session, and when. */
  #themselves = new Map();

  /**
   * `said(id, have)` reads what was said in a session, see `Transcripts`, and `openIn()` tells which one has which
   * conversation. `type(id, data)` types there, `wroteAt(id)` is when somebody has typed a text there last, and `shows(id)`
   * is what stands at the bottom of its screen. `tell` hears of every change.
   */
  constructor(file, { said, openIn, wroteAt = () => 0, shows = () => "", type, tell = () => {}, after = AFTER_MS, settles = SETTLES_MS }) {
    this.#file = file;
    this.#said = said;
    this.#openIn = openIn;
    this.#wroteAt = wroteAt;
    this.#shows = shows;
    this.#type = type;
    this.#tell = tell;
    this.#after = after;
    this.#settles = settles;
  }

  /** Those that were left waiting when Tron ended. */
  start() {
    for (const key of this.#records.keys()) this.#plan(key);
  }

  get isUnsaved() {
    return !!this.#writer?.waiting;
  }

  /** Tron ends. What is wanted is on the disk then. */
  async stop() {
    this.#isOver = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    if (this.#writer?.waiting) await this.#writer.save();
  }

  /**
   * The limit that the agent in a session has reached, when that was the last thing: which one, when it is over, and
   * whether it goes on then. Undefined as long as nobody can say that.
   */
  async limit(id) {
    const now = await this.#said(id);
    const limit = now && limitIn(now.said);
    const isItself = !!limit && (await this.#goesByItself(id));
    this.#note(id, isItself ? limit.until : undefined);
    // Whoever writes there goes on themselves.
    if (now && (!limit || (await this.#isWritten(id, this.#records.get(now.key))))) this.#keep(now.key, null);
    if (!limit) return null;
    if (isItself) return { ...limit, goesOn: true };
    const known = this.#records.get(now.key);
    if (!known && Date.now() - (now.said.findLast((one) => one.limit).at ?? 0) < SAYS_MS) return undefined;
    return { ...limit, goesOn: !!known && !known.failed, ...(known?.failed && { failed: true }) };
  }

  #goesByItself = async (id) => BY_ITSELF.test(((await this.#shows(id)) ?? "").replace(/\s+/g, " "));
  #note(id, until) {
    if (this.#themselves.get(id) === until) return;
    if (until) this.#themselves.set(id, until);
    else this.#themselves.delete(id);
    this.#tell(this.waiting());
  }

  /** Somebody wants it to go on then, or not any more. */
  async want(id, isOn) {
    const now = await this.#said(id);
    const limit = now && limitIn(now.said);
    if (!limit) return false;
    if (await this.#goesByItself(id)) {
      if (isOn) return true;
      this.#type(id, ESCAPE);
      await wait(CLOSES_MS);
    }
    this.#keep(now.key, isOn ? { at: limit.until, id, since: Date.now() } : null);
    // What to do then was still asked there, and that has its answer now.
    if (isOn && !limit.isPlain) this.#type(id, ESCAPE);
    return true;
  }

  /** The sessions in which that waits, and until when. */
  waiting() {
    const themselves = [...this.#themselves].filter(([, at]) => Date.now() - at < ABOUT_TO_MS);
    return Object.fromEntries([...themselves, ...[...this.#records.values()].filter(({ failed }) => !failed).map(({ id, at }) => [id, at])]);
  }

  #isWritten = async (id, record) => !!record && (await this.#wroteAt(id)) > (record.since ?? 0);

  get #records() {
    if (!this.#kept) {
      const found = Object.entries(readJson(this.#file()) ?? {});
      this.#kept = new Map(found.filter(([, record]) => Date.now() - record?.at < TOO_LATE_MS));
    }
    return this.#kept;
  }

  #keep(key, record) {
    if (!record && !this.#records.has(key)) return;
    if (record) this.#records.set(key, record);
    else this.#records.delete(key);
    this.#writer ??= new Writer(this.#file(), () => JSON.stringify(Object.fromEntries(this.#records)), (error) => console.error("[Terminal] Could not save what goes on later:", error));
    void this.#writer.save();
    this.#plan(key);
    this.#tell(this.waiting());
  }

  #plan(key, ms) {
    clearTimeout(this.#timers.get(key));
    this.#timers.delete(key);
    const record = this.#records.get(key);
    if (!record || record.failed || this.#isOver) return;
    // Longer than that a timer cannot wait, and a computer that slept is late.
    const until = ms ?? Math.min(record.at + this.#after - Date.now(), LOOK_MS);
    const timer = setTimeout(() => {
      if (Date.now() < record.at + this.#after) this.#plan(key);
      else void this.#goOn(key, record).catch(() => this.#plan(key, LOOK_MS));
    }, Math.max(0, until));
    timer.unref?.();
    this.#timers.set(key, timer);
  }

  async #goOn(key, record) {
    if (Date.now() - record.at > TOO_LATE_MS) return this.#keep(key, null);
    /** Somebody has called it off meanwhile, or Tron ends. */
    const isOff = () => this.#isOver || this.#records.get(key) !== record;
    const id = (await this.#openIn()).get(key);
    if (isOff()) return;
    // Its session is closed for now, or the agent is still coming back.
    if (!id) return this.#plan(key, LOOK_MS);
    const { said, ...have } = await this.#said(id);
    const isWritten = await this.#isWritten(id, record);
    if (isOff()) return;
    const limit = limitIn(said);
    if (have.key !== key || !limit || isWritten) return this.#keep(key, null);
    if (await this.#goesByItself(id)) return this.#plan(key, LOOK_MS);
    if (isOff()) return;
    for (let i = 0; i < TRIES; i++) {
      if (!limit.isPlain) {
        this.#type(id, ESCAPE);
        await wait(CLOSES_MS);
        if (isOff()) return;
      }
      this.#type(id, `\x1b[200~${WORDS}\x1b[201~\r`);
      const isAsked = await this.#isAsked(id, have);
      if (isOff()) return;
      if (!isAsked) continue;
      this.#keep(key, null);
      return this.#lookAgain(key, id, record);
    }
    this.#keep(key, { ...record, failed: true });
  }

  async #lookAgain(key, id, { rounds = 1 }) {
    await wait(this.#settles);
    const now = await this.#said(id);
    const limit = now?.key === key && limitIn(now.said);
    if (limit && rounds < MOST_ROUNDS && !this.#isOver && !this.#records.has(key) && limit.until - Date.now() < HOURS_MS) this.#keep(key, { at: limit.until, id, since: Date.now(), rounds: rounds + 1 });
  }

  async #isAsked(id, have) {
    for (const until = Date.now() + TAKES_MS; Date.now() < until; ) {
      await wait(ASKS_AGAIN_MS);
      const next = await this.#said(id, have);
      if (next?.isNew || next?.said.some(({ asks, says, uses }) => asks || says || uses)) return true;
    }
    return false;
  }
}

module.exports = { GoesOn, limitIn };
