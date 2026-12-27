// The files the app and the server read and write while they run.
const fs = require("node:fs");
const { readJson, sweep, Writer } = require("./files.cjs");
const { holdsSecret, isSealed, keepSealed, withoutSealed } = require("./secrets.cjs");

const isPlain = (secret) => !isSealed(secret);
const LONG_AGO = 30 * 86_400_000;

/** One thing after the other, also when the first has to wait for the keychain. */
class Turns {
  #last = Promise.resolve();
  take(task) {
    const turn = this.#last.then(task);
    this.#last = turn.catch(() => {});
    return turn;
  }
}

/**
 * A small JSON file with keys or passwords in it. Another process may write it as well,
 * so it is read again when it has changed. The keychain is only asked when there is a secret.
 */
class KeptFile {
  #file;
  #keychain;
  #onBroken;
  #onError;
  #turns = new Turns();
  #writer;
  #vault = null;
  #value;
  #seen = null;

  constructor(file, { keychain, onBroken, onError }) {
    this.#file = file;
    this.#keychain = keychain;
    this.#onBroken = onBroken;
    this.#onError = onError;
    this.#writer = new Writer(file, () => JSON.stringify(this.#value, this.#vault?.sealing, 2), onError);
  }

  async #load() {
    if (this.#writer.waiting) return;
    const { mtimeMs = 0, size = 0, ino = 0 } = fs.statSync(this.#file, { throwIfNoEntry: false }) ?? {};
    const state = `${mtimeMs} ${size} ${ino}`;
    if (state === this.#seen) return;
    const first = this.#seen === null;
    const value = readJson(this.#file, this.#onBroken);
    let convert = false;
    if (holdsSecret(value)) {
      this.#vault = await this.#keychain();
      convert = this.#vault.seals && holdsSecret(value, isPlain);
      await this.#vault.openIn(value);
    }
    this.#value = value;
    this.#seen = state;
    if (convert) await this.#writer.save();
    if (first) sweep(this.#file);
  }

  /** What the file holds, or undefined when there is none. A secret that cannot be opened is left out. */
  read() {
    return this.#turns.take(async () => {
      await this.#load();
      return this.#shown();
    });
  }

  #shown() {
    return this.#value === undefined ? undefined : withoutSealed(this.#value);
  }

  /** The same at once. The keychain is not asked, so secrets can be sealed still. */
  peek() {
    return this.#writer.waiting ? this.#value : readJson(this.#file, this.#onBroken);
  }

  /**
   * Changes what the file holds, with nobody else in between. Answers once it is on the disk,
   * and whether that worked. A file that could not be read is not written over.
   */
  async update(change) {
    try {
      const saved = await this.#turns.take(async () => {
        await this.#load();
        const value = change(this.#shown());
        if (holdsSecret(value)) this.#vault = await this.#keychain();
        this.#value = keepSealed(this.#value, value);
        return { on: this.#writer.save() };
      });
      return await saved.on;
    } catch (error) {
      this.#onError?.(error);
      return false;
    }
  }

  write(value) {
    return this.update(() => value);
  }
}

/** What was changed goes in, and what others have changed meanwhile stays. Null takes one away. */
const withFields = (value, fields) => Object.fromEntries(Object.entries({ ...value, ...fields }).filter(([, one]) => one !== null));

/**
 * What a page keeps between two starts: parts by name, and in `_agent` the conversations
 * by session. The file is read once. Each part is kept as text, so a change costs what has
 * changed and not everything there is.
 */
class SessionsFile {
  #file;
  #keychain;
  #onBroken;
  #onError;
  #turns = new Turns();
  #writer;
  #vault = null;
  #parts = null;
  #agent = null;
  #closed = {};

  constructor(file, { keychain, onBroken, onError }) {
    this.#file = file;
    this.#keychain = keychain;
    this.#onBroken = onBroken;
    this.#onError = onError;
    this.#writer = new Writer(file, () => this.#text(), onError);
  }

  /** The file in pieces, because turning all of it into bytes at once takes long. */
  #text() {
    const object = (parts) => ["{", ...parts.map((part, n) => (n ? [",", part] : part)), "}"].flat(2);
    const named = ([name, text]) => `${JSON.stringify(name)}:${text}`;
    const parts = [...this.#parts].map(named);
    if (Object.keys(this.#closed).length) parts.push(named(["_closed", JSON.stringify(this.#closed)]));
    if (this.#agent) parts.push(['"_agent":', ...object([...this.#agent].map(named))]);
    return object(parts);
  }

  /** True when the text is another one than before. */
  #put(parts, name, value) {
    const text = JSON.stringify(value, this.#vault?.sealing);
    if (text === parts.get(name)) return false;
    if (text === undefined) parts.delete(name);
    else parts.set(name, text);
    return true;
  }

  #load() {
    if (this.#parts) return;
    const { _agent, _agentPatch: _, _closed, ...rest } = readJson(this.#file, this.#onBroken) ?? {};
    sweep(this.#file);
    this.#parts = new Map();
    for (const name of Object.keys(rest)) this.#put(this.#parts, name, rest[name]);
    if (!_agent) return;
    this.#agent = new Map();
    for (const id of Object.keys(_agent)) this.#put(this.#agent, id, _agent[id]);
    this.#forget(_closed ?? {});
  }

  /** Conversations stay for a while after their session has gone from the layout. */
  #forget(closed, now = Date.now()) {
    const layout = this.#parts.get("_layout") ?? "";
    for (const id of this.#agent.keys()) {
      if (layout.includes(id)) continue;
      const since = closed[id] ?? now;
      if (now - since > LONG_AGO) this.#agent.delete(id);
      else this.#closed[id] = since;
    }
  }

  #merge({ _agent, _agentPatch, ...rest }) {
    let changed = false;
    for (const name of Object.keys(rest)) changed = this.#put(this.#parts, name, rest[name]) || changed;
    if (_agent !== undefined) {
      this.#agent = _agent && new Map(Object.keys(_agent).map((id) => [id, JSON.stringify(_agent[id])]));
      changed = true;
    }
    for (const [id, conversation] of Object.entries(_agentPatch ?? {})) {
      this.#agent ??= new Map();
      delete this.#closed[id];
      changed = this.#put(this.#agent, id, conversation ?? undefined) || changed;
    }
    return changed;
  }

  /** Everything there is, also what is not on the disk yet. Null when there is nothing. */
  read() {
    return this.#turns.take(async () => {
      this.#load();
      if (!this.#parts.size && !this.#agent) return null;
      const { _closed, ...value } = JSON.parse(this.#text().join(""));
      if (!holdsSecret(value._layout)) return value;
      this.#vault = await this.#keychain();
      const convert = this.#vault.seals && holdsSecret(value._layout, isPlain);
      await this.#vault.openIn(value._layout);
      if (convert) {
        this.#put(this.#parts, "_layout", value._layout);
        await this.#writer.save();
      }
      return { ...value, _layout: withoutSealed(value._layout) };
    });
  }

  /**
   * Replaces the parts it names. `_agentPatch` does the same for single conversations in
   * `_agent`, and null removes one. Answers once it is on the disk.
   */
  async write(data) {
    try {
      const saved = await this.#turns.take(async () => {
        this.#load();
        if (holdsSecret(data._layout)) this.#vault = await this.#keychain();
        return { on: this.#merge(data) || this.#writer.waiting ? this.#writer.save() : true };
      });
      return await saved.on;
    } catch (error) {
      this.#onError?.(error);
      return false;
    }
  }

  /** For a page that is about to go and cannot wait. */
  writeSync(data) {
    try {
      this.#load();
      if (this.#merge(data)) void this.#writer.save();
      return this.#writer.flush();
    } catch (error) {
      this.#onError?.(error);
      return false;
    }
  }
}

module.exports = { KeptFile, SessionsFile, withFields };
