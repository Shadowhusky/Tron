// The computer at the other end of an SSH session, as far as reading along with an agent there needs it. It answers what
// HERE answers for this one, see disk.cjs. A small Python program there does that, see looker.py.
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const zlib = require("node:zlib");
const { QUIET } = require("./git.cjs");
const { frame, reader, startProgram } = require("./sshProgram.cjs");

const LOOKER = fs.readFileSync(path.join(__dirname, "looker.py"), "utf8");
const ANSWERS_MS = 30_000;
/** So long a file that was there still is. */
const THERE_MS = 10_000;
/** Where the program has ended by itself, nobody starts it again for so long. */
const AGAIN_MS = 30_000;
const inflate = promisify(zlib.inflate);
const error = (why, text) => Object.assign(new Error(text), { why });

/** The program at the end of one connection, and who waits for an answer from it. */
class Looker {
  isOver = false;
  #waiting = new Map();
  #asked = 0;
  #channel;

  constructor(client) {
    this.client = client;
    this.#channel = new Promise((resolve, reject) => {
      startProgram(client, LOOKER, "tron looks", (error, channel) => {
        if (error) return reject(error);
        channel.on("data", reader((kind, body) => this.#hear(kind, body.readUInt32BE(0), body.subarray(4)), "abe"));
        channel.on("error", () => {}).on("close", () => this.#end());
        channel.stderr.resume();
        resolve(channel);
      });
    });
    this.#channel.catch(() => this.#end());
  }

  async ask(what, about) {
    const channel = await this.#channel;
    if (this.isOver) throw new Error("Nobody answers there.");
    return new Promise((resolve, reject) => {
      const n = ++this.#asked;
      const late = setTimeout(() => this.#waiting.delete(n) && reject(error("slow", "It takes too long.")), ANSWERS_MS);
      late.unref?.();
      this.#waiting.set(n, { resolve, reject, late });
      channel.write(frame("q", { n, what, ...about }));
    });
  }

  close() {
    this.#channel.then((channel) => channel.close(), () => {});
  }

  #hear(kind, n, body) {
    const { resolve, reject, late } = this.#waiting.get(n) ?? {};
    if (!this.#waiting.delete(n)) return;
    clearTimeout(late);
    if (kind === "e") reject(new Error(body.toString()));
    else if (kind === "b") inflate(body).then(resolve, reject);
    else resolve(JSON.parse(body.toString()));
  }

  #end() {
    this.isOver = true;
    for (const { reject, late } of this.#waiting.values()) {
      clearTimeout(late);
      reject(error("away", "The connection is gone."));
    }
    this.#waiting.clear();
  }
}

class ServerDisk {
  path = path.posix;
  #session;
  #looker = null;
  #beganAt = 0;
  #home = null;
  #seen = new Map();

  /** `session` has the connection of the moment, `sshClient`, and the number of its shell there, `shellThere`. */
  constructor(session) {
    this.#session = session;
  }

  async #ask(what, about) {
    const { connected, sshClient: client } = this.#session;
    if (!connected) throw error("away", "There is no connection.");
    if (this.#looker?.client !== client) this.#beganAt = 0;
    if (!this.#looker || this.#looker.client !== client || this.#looker.isOver) {
      if (Date.now() - this.#beganAt < AGAIN_MS) throw new Error("Nobody answers there.");
      this.#beganAt = Date.now();
      this.#looker = new Looker(client);
    }
    return this.#looker.ask(what, about);
  }

  /** Nobody reads along any more. */
  close() {
    this.#looker?.close();
    this.#looker = null;
  }

  home() {
    return (this.#home ??= this.#ask("home").catch((error) => {
      this.#home = null;
      throw error;
    }));
  }
  variable() {
    return undefined;
  }
  variableOfShell = async (name) => (await this.#ask("variable", { name, pid: this.#session.shellThere?.pid })) ?? undefined;
  sizeOf = (file) => this.#ask("size", { file });
  read = async (file, from, to) => (to > from ? this.#ask("read", { file, from, to }) : Buffer.alloc(0));
  text = async (file) => (await this.#ask("read", { file })).toString("utf8");
  list = async (folder) => (await this.#ask("names", { folder }).catch(() => [])).map(([name, isFolder]) => ({ name, isFolder }));
  async exists(file) {
    if (Date.now() - (this.#seen.get(file) ?? 0) < THERE_MS) return true;
    const isThere = await this.#ask("exists", { file });
    if (isThere) this.#seen.set(file, Date.now());
    return isThere;
  }
  /** Nobody waits for the first bytes of every picture. It has its size once it is there. */
  pictureSize() {
    return {};
  }
  foldersOf = async (cwd) => (cwd ? this.#ask("folders", { cwd }) : []);
  git = async (args, { cwd }) => ({ out: await this.#ask("git", { args: [...QUIET, ...args], cwd }) });
  compare = (how) => this.#ask("compare", how);
  inside = (how) => this.#ask("inside", how);
  programsOn = ({ pid }) => this.#ask("programs", { pid });
  runs = (pid) => this.#ask("runs", { pid });
}

module.exports = { ServerDisk };
