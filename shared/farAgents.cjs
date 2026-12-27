// What agents at the other end of an SSH connection say of themselves: with which words each of them would come back, and
// so which conversation it has. Their shells go on without Tron, so that is kept for the next time.
const { createHmac, randomBytes } = require("node:crypto");
const { readJson, Writer } = require("./files.cjs");
const { readReport, REPORT } = require("./resumeReports.cjs");

/** Shells there end after a day without a connection, but somebody may be connected for weeks. */
const KEPT_MS = 30 * 24 * 60 * 60_000;

class FarAgents {
  #file;
  #kept = null;
  #writer = null;

  /** `file` is asked for when it is needed. Nobody else may read it: it has the secret for the tokens. */
  constructor(file) {
    this.#file = file;
  }

  get #known() {
    if (!this.#kept) {
      const { secret, sessions = {} } = readJson(this.#file()) ?? {};
      const recent = Object.entries(sessions).filter(([, { at }]) => Date.now() - at < KEPT_MS);
      this.#kept = { secret: secret ?? randomBytes(32).toString("base64url"), sessions: Object.fromEntries(recent) };
      if (!secret) this.#save();
    }
    return this.#kept;
  }

  #save() {
    this.#writer ??= new Writer(this.#file(), () => JSON.stringify(this.#kept), (error) => console.error("[SSH] Could not save which conversations agents have:", error));
    void this.#writer.save();
  }

  /** The secret for the environment of a shell. It is the same whenever somebody comes back to that shell. */
  token(id) {
    return createHmac("sha256", this.#known.secret).update(id).digest("base64url");
  }

  /** Gets only what is complete of the output, see `SessionHistory.add`. */
  hear(id, text) {
    if (!text.includes("\x1b]7577;")) return;
    for (const [, body] of text.matchAll(REPORT)) {
      // The clock there can be wrong, and after a break in the connection the last output comes again.
      const report = readReport(body, this.token(id), null);
      if (!report) continue;
      const others = this.reports(id).filter(({ pid }) => pid !== report.pid);
      const { pid, words } = report;
      this.#known.sessions[id] = { at: Date.now(), reports: words ? [...others, { pid, words }] : others };
      this.#save();
    }
  }

  reports(id) {
    return this.#known.sessions[id]?.reports ?? [];
  }

  /** The shell has ended. */
  ended(id) {
    if (!this.#known.sessions[id]) return;
    delete this.#known.sessions[id];
    this.#save();
  }
}

module.exports = { FarAgents };
