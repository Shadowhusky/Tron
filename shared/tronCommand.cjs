// The `tron` command for what runs in a terminal of Tron: an agent opens terminals beside its own, reads them and waits
// for them. It comes through a door that only this user can reach, and each terminal has a secret of its own there, which
// tells where a command comes from. It reaches nothing but what was opened from there.
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { COMMAND } = require("./commandFile.cjs");
const { programsOn } = require("./programsOn.cjs");
const { typeAtPrompt } = require("./shellStart.cjs");

const MOST_OPEN = 20;
const MOST_LINES = 2_000;
const LINES = 60;
const LONGEST_REQUEST = 200_000;
const LOOK_MS = 150;
/** The tools of agents give up on a command after two minutes. It is better to say so before that. */
const PATIENCE_S = 100;
/** An agent takes a moment until it works, and pauses in between. */
const BEGINS_MS = 15_000;
const PAUSES_MS = 1_500;
const PASTE_MS = 60;

/** After this it is said that somebody is being asked. */
const SLOW_MS = 1_500;
/** On a busy computer a shell takes seconds to start. */
const ACT_MS = 30_000;

const TIMED_OUT = 124;
const NO_WINDOW = "Tron has no window open, so nobody could allow or see that.";

const KEYS = {
  enter: "\r", return: "\r", esc: "\x1b", escape: "\x1b", tab: "\t", "shift+tab": "\x1b[Z", space: " ", backspace: "\x7f", delete: "\x1b[3~",
  up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D", home: "\x1b[H", end: "\x1b[F", pageup: "\x1b[5~", pagedown: "\x1b[6~",
};
function keyOf(name) {
  const key = name.toLowerCase();
  const letter = /^(?:ctrl|control|\^)[+-]?([a-z[\\\]^_])$/.exec(key)?.[1];
  return KEYS[key] ?? (letter ? String.fromCharCode(letter.toUpperCase().charCodeAt(0) & 31) : name.length === 1 ? name : undefined);
}

/** Said to whoever used the command, who can do something about it. */
class Refusal extends Error {}

/** Whoever reads a page on the net could be told something with its address. One of this computer tells nobody anything. */
const isOwnPage = (url) => /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(url);
/** An agent may show something, and end what it has started. */
const isHarmless = ({ what, file, url, keys }) => what === "close" || (what === "show" && (!!file || isOwnPage(url))) || (what === "press" && keys.every((name) => keyOf(name) === "\x03"));

/** "src/app.ts:12" is a file and a line, unless there is a file of that name. */
function fileAt(place, cwd) {
  const [, name, line] = /^(.*?)(?::(\d+)(?::\d+)?)?$/s.exec(place);
  const found = [place, name].map((one) => path.resolve(cwd, one)).find((one) => fs.statSync(one, { throwIfNoEntry: false })?.isFile());
  if (!found) throw new Refusal(`There is no file ${place} in ${cwd}`);
  return { file: found, line: found === path.resolve(cwd, place) ? undefined : Number(line) };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lasted = (ms) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

class TronCommand {
  #find;
  #tell;
  #server = null;
  #address = null;
  /** The session of each secret. */
  #panes = new Map();
  /** What was opened from a session, in its order. Numbers stay, so a closed one leaves its place empty. */
  #opened = new Map();
  /** Sessions where somebody has said "Always allow here". */
  #trusted = new Set();
  /** What a page still has to answer, by its number. */
  #open = new Map();
  #asked = 0;

  /**
   * `find(sessionId)` gives a session, as for `VisibleCommands`. `tell(step, ask)` reaches every page that shows it:
   * somebody is asked something ("asks"), the window has to do something ("acts"), or a question is over ("gone"). What
   * the pages say to that comes back through `hear`.
   */
  constructor(find, tell) {
    this.#find = find;
    this.#tell = tell;
  }

  /** An answer from a page: "allow", "always" or "deny" for what it was asked, or what the window has done. Null where nobody is. */
  hear(step, { id, n, answer }) {
    const open = this.#open.get(n);
    if (open?.step === step && open.ask.id === id) open.over(answer);
  }

  /** The questions about a session that are still open, for a page that comes later. */
  undecided(sessionId) {
    return [...this.#open.values()].filter(({ step, ask }) => step === "asks" && ask.id === sessionId).map(({ ask }) => ask);
  }

  /** What a shell needs in its environment. */
  environment(sessionId) {
    const secret = randomBytes(24).toString("base64url");
    this.#panes.set(secret, sessionId);
    return { TRON_PANE: secret, TRON_DOOR: this.#listen() };
  }

  ended(sessionId) {
    for (const [secret, id] of this.#panes) if (id === sessionId) this.#panes.delete(secret);
    this.#opened.delete(sessionId);
    this.#trusted.delete(sessionId);
  }

  close() {
    this.#server?.close();
    this.#server = null;
    if (process.platform !== "win32" && this.#address) fs.rmSync(path.dirname(this.#address), { recursive: true, force: true });
  }

  #listen() {
    if (this.#server) return this.#address;
    const windows = process.platform === "win32";
    // The system takes no longer name for such a door than about a hundred letters.
    const folder = os.tmpdir().length < 80 ? os.tmpdir() : "/tmp";
    this.#address = windows ? `\\\\.\\pipe\\tron-${randomBytes(12).toString("hex")}` : path.join(fs.mkdtempSync(path.join(folder, "tron-")), "door");
    this.#server = net.createServer({ allowHalfOpen: true }, (caller) => this.#hear(caller));
    this.#server.on("error", (error) => console.error("[Tron] The door for the tron command:", error.message));
    this.#server.listen(this.#address, () => !windows && fs.chmodSync(this.#address, 0o600));
    this.#server.unref();
    return this.#address;
  }

  #hear(caller) {
    const gone = new AbortController();
    const tell = (message) => caller.writable && caller.write(`${JSON.stringify(message)}\n`);
    let said = "";
    caller.setEncoding("utf8");
    caller.on("error", () => gone.abort()).on("close", () => gone.abort());
    const listen = (part) => {
      said += part;
      const end = said.indexOf("\n");
      if (end < 0) return said.length > LONGEST_REQUEST ? void caller.destroy() : undefined;
      caller.off("data", listen).resume();
      void this.#answer(said.slice(0, end), tell, gone.signal).then((answer) => {
        tell(answer);
        caller.end();
      });
    };
    caller.on("data", listen);
  }

  async #answer(line, tell, signal) {
    try {
      const { pane, does, ...request } = JSON.parse(line);
      const from = this.#panes.get(pane);
      if (!from || !this.#find(from)) throw new Refusal("This terminal does not belong to a Tron that is running.");
      const act = Object.hasOwn(this.#does, does) && this.#does[does];
      if (!act) throw new Refusal(`Tron does not know "${does}". See: tron help`);
      return { code: 0, ...(await act(from, request, { note: (text) => tell({ note: text }), signal })) };
    } catch (error) {
      if (!(error instanceof Refusal)) console.error("[Tron] The tron command failed:", error);
      return { error: error instanceof Refusal ? error.message : "Tron could not do that.", code: 1 };
    }
  }

  #does = {
    run: async (from, { command, cwd, name, waits, until, beside, timeout }, { note, signal }) => {
      if (!command?.trim()) throw new Refusal('Say what to run, such as: tron run "npm run dev"');
      const all = this.#opened.get(from) ?? [];
      if (all.filter(({ id }) => this.#find(id)).length >= MOST_OPEN) throw new Refusal(`${MOST_OPEN} terminals are open from here. Close one first: tron close 1`);
      const { id } = await this.#asks("open", from, { command, cwd, name, beside }, { note, signal });
      const child = { id, name: name || command.trim().split("\n")[0].slice(0, 40), number: all.length + 1 };
      this.#opened.set(from, [...all, child]);
      const session = this.#find(id);
      if (!session || !(await typeAtPrompt(session, command))) throw new Refusal(`Terminal ${child.number} is open, but its shell did not take the command.`);
      const started = `Terminal ${child.number} runs it.`;
      if (!waits && !until) return { text: `${started} Read it with: tron read ${child.number}` };
      note(started);
      return this.#waitFor(child, { until, timeout }, signal);
    },
    read: (from, { which, lines = LINES }) => {
      const child = this.#child(from, which);
      return { text: `${this.#text(child, lines)}\n[${this.#stateOf(child)}]` };
    },
    wait: (from, { which, until, timeout }, { signal }) => this.#waitFor(this.#child(from, which), { until, timeout }, signal),
    type: async (from, { which, text, isDone = true }, { note, signal }) => {
      const child = this.#child(from, which);
      await this.#asks("type", from, { child: child.id, name: child.name, text }, { note, signal });
      const { type, output } = this.#find(child.id) ?? {};
      if (!type) throw new Refusal(`Terminal ${child.number} is closed.`);
      const isPaste = /[\n\t]/.test(text) && output.picture.takesPastes;
      type(isPaste ? `\x1b[200~${text.replaceAll("\x1b", "").replace(/\r?\n/g, "\r")}\x1b[201~` : text.replace(/\r?\n/g, "\r"));
      if (!isDone) return {};
      // An agent takes a Return that comes along with a paste for a part of it.
      await wait(PASTE_MS);
      type("\r");
      return {};
    },
    press: async (from, { which, keys }, { note, signal }) => {
      const child = this.#child(from, which);
      const pressed = keys.map((name) => keyOf(name) ?? (() => { throw new Refusal(`Tron knows no key "${name}". Some that it knows: ${Object.keys(KEYS).join(", ")}, ctrl+c`); })());
      await this.#asks("press", from, { child: child.id, name: child.name, keys }, { note, signal });
      for (const key of pressed) this.#find(child.id)?.type(key);
      return {};
    },
    list: (from) => {
      const all = (this.#opened.get(from) ?? []).filter(({ id }) => this.#find(id));
      return { text: all.length ? all.map((child) => `${child.number}  ${child.name}  [${this.#stateOf(child)}]`).join("\n") : "No terminal is open from here." };
    },
    close: async (from, { which }, { note, signal }) => {
      const child = this.#child(from, which);
      await this.#asks("close", from, { child: child.id }, { note, signal });
      return {};
    },
    open: async (from, { place, cwd }, { note, signal }) => {
      if (!place) throw new Refusal("Say what to open, such as: tron open src/app.ts:12");
      await this.#asks("show", from, /^https?:\/\//i.test(place) ? { url: place } : fileAt(place, cwd), { note, signal });
      return {};
    },
  };

  /** Does it once somebody has allowed it. Whoever types the command at the prompt has done so by that. */
  async #asks(what, from, data, { note, signal }) {
    const ask = { what, id: from, ...data, byAgent: this.#find(from).output.says.isAgentsTurn, isTrusted: this.#trusted.has(from) };
    if (!isHarmless(ask) && !(await this.#isByHand(from))) await this.#decide(ask, note, signal);
    if (what === "type" || what === "press") return {};
    const done = await this.#ask("acts", ask, signal, ACT_MS);
    if (!done || done.refused) throw new Refusal(done?.refused || NO_WINDOW);
    return done;
  }

  async #decide(ask, note, signal) {
    const slow = setTimeout(() => note("Waiting for somebody to allow this in Tron."), SLOW_MS);
    const said = await this.#ask("asks", ask, signal).finally(() => clearTimeout(slow));
    if (signal.aborted) throw new Refusal("Nobody waits for this any more.");
    if (!said) throw new Refusal(NO_WINDOW);
    if (said === "always") this.#trusted.add(ask.id);
    else if (said !== "allow") throw new Refusal("Somebody said no to that in Tron. Do not try it another way, ask them.");
  }

  /** Settles with what a page says, or with null when nobody waits any more. */
  #ask(step, ask, signal, patience) {
    const n = ++this.#asked;
    const numbered = { ...ask, n };
    return new Promise((resolve) => {
      const late = patience && setTimeout(() => over(null), patience);
      const over = (answer) => {
        clearTimeout(late);
        signal.removeEventListener("abort", gone);
        if (this.#open.delete(n) && step === "asks") this.#tell("gone", { id: ask.id, n });
        resolve(answer);
      };
      const gone = () => over(null);
      this.#open.set(n, { step, ask: numbered, over });
      signal.addEventListener("abort", gone);
      this.#tell(step, numbered);
    });
  }

  /**
   * Whether somebody has typed the command at the prompt. A program can print what a shell says of its commands, so only
   * the system is asked: nothing else is in front of the terminal then. Windows does not tell which programs those are.
   */
  async #isByHand(from) {
    const { shell, output } = this.#find(from);
    if (output.says.isAgentsTurn || output.says.running?.isAgents) return false;
    const front = (await programsOn(shell))?.filter(({ isInFront }) => isInFront) ?? [];
    return front.length > 0 && front.every(({ parent, started }) => parent === shell.pid && started?.includes(COMMAND));
  }

  #child(from, which) {
    const all = this.#opened.get(from) ?? [];
    const wanted = String(which ?? "").trim().toLowerCase();
    const found = all.find(({ number }) => String(number) === wanted) ?? all.find(({ name }) => name.toLowerCase() === wanted);
    if (found && this.#find(found.id)) return found;
    const open = all.filter(({ id }) => this.#find(id)).map(({ number, name }) => `${number} (${name})`).join(", ");
    throw new Refusal(`${found ? `Terminal ${found.number} is closed.` : wanted ? `There is no terminal "${which}" that was opened from here.` : "Say which terminal."} ${open ? `Open: ${open}` : "None is open."}`);
  }

  #text = ({ id }, lines) => this.#find(id).output.picture.read(Math.min(Math.max(1, Number(lines) || LINES), MOST_LINES));

  #stateOf({ id }) {
    const session = this.#find(id);
    if (!session) return "closed";
    const { running, last, agent } = session.output.says;
    if (running && agent) return agent.needsYou ? "needs an answer" : agent.working ? "is working" : "is waiting for its next message";
    if (running) return `running for ${lasted(Date.now() - running.at)}`;
    return last ? `ended with code ${last.code} after ${lasted(last.ms)}` : "nothing runs there";
  }

  /** Until a text shows, the command has ended, or an agent that runs there has finished its turn. */
  async #waitFor(child, { until, timeout = PATIENCE_S }, signal) {
    const from = Date.now();
    let worked = false;
    let quietSince = 0;
    for (;;) {
      const session = this.#find(child.id);
      const said = (code) => ({ text: `${session.output.picture.read(LINES, !session.output.says.running)}\n[${this.#stateOf(child)}]`.trimStart(), code });
      if (!session) return { text: `Terminal ${child.number} is closed.`, code: 1 };
      const { running, last, agent } = session.output.says;
      // The line that starts a program can have the text in it too.
      if (until && session.output.picture.read(MOST_LINES, true).includes(until)) return said(0);
      if (!running && last) return until ? { ...said(1), error: `It ended, and "${until}" did not show.` } : said(last.code);
      if (!until && running && agent) {
        worked ||= agent.working;
        quietSince = agent.working ? 0 : quietSince || Date.now();
        if (quietSince && Date.now() - quietSince > (worked || agent.needsYou ? PAUSES_MS : BEGINS_MS)) return said(0);
      }
      if (signal.aborted) return { code: 1 };
      if (Date.now() - from > timeout * 1000) return { ...said(TIMED_OUT), error: `Not yet after ${timeout} s. To wait on: tron wait ${child.number}${until ? ` --until "${until}"` : ""}` };
      await wait(LOOK_MS);
    }
  }
}

module.exports = { TronCommand, keyOf };
