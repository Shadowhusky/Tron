// Every conversation that somebody has had with Claude Code or Codex in a terminal of this computer, to be found again and
// gone on with. Both keep lists of what they were asked, so the conversations themselves need not be read.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const claudeSays = require("./claudeSays.cjs");
const { loginVariables } = require("./loginShell.cjs");
const { withoutPlaces } = require("./saidShort.cjs");

const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const CLAUDE_FILE = new RegExp(`^(${ID})\\.jsonl$`, "i");
const CODEX_FILE = new RegExp(`-(${ID})\\.jsonl$`, "i");
/** So much at both ends of a file tells what it is called, where it is about, and who has begun it. */
const END = 64 * 1024;
const AT_ONCE = 16;
const MOST = 40;
/** So much of a request stands around the words that were looked for. */
const AROUND = 120;
const LONGEST_TITLE = 200;

/** Begun by somebody in a terminal or an editor. What programs begin is their own, and what the app of Claude has begun need not go on in a terminal. */
const BY_HAND = /"entrypoint":"(?:cli|claude-vscode|remote-control)"/;
const CODEX_BY_HAND = ["cli", "vscode"];

const list = (folder) => fs.promises.readdir(folder, { withFileTypes: true }).catch(() => []);
const isFolder = (at) => fs.promises.stat(at).then((stat) => stat.isDirectory(), () => false);

/** What a list says, one object for each line that is whole. */
async function linesOf(file) {
  const text = await fs.promises.readFile(file, "utf8").catch(() => "");
  return text.split("\n").flatMap((line) => {
    try {
      return line ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
}

/** Both ends of a file as lines, without the ones that were cut. */
async function endsOf(file, size) {
  const handle = await fs.promises.open(file, "r");
  try {
    const read = async (from, length) => {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, from);
      return buffer.toString("utf8", 0, bytesRead).split("\n");
    };
    const first = await read(0, Math.min(END, size));
    if (size <= END) return [first, []];
    return [first.slice(0, -1), (await read(Math.max(END, size - END), Math.min(END, size - END))).slice(1)];
  } finally {
    await handle.close();
  }
}

/** However long it is: Codex puts its instructions there. */
async function firstLineOf(file) {
  let text = "";
  for await (const piece of fs.createReadStream(file, { encoding: "utf8", highWaterMark: END })) {
    text += piece;
    if (piece.includes("\n")) break;
  }
  return text.split("\n")[0];
}

const textIn = (line, field) => {
  const found = new RegExp(`"${field}":("(?:[^"\\\\]|\\\\.)*")`).exec(line)?.[1];
  return found && JSON.parse(found);
};
const lastWith = (lines, field) => lines.findLast((line) => line.includes(`"${field}":"`));

/** What Claude Code notes about a conversation: its name, its folder, and the first thing that somebody has asked. */
async function aboutClaude(file, size) {
  const [first, last] = await endsOf(file, size);
  const all = [...first, ...last];
  if (!all.some((line) => BY_HAND.test(line))) return null;
  const own = lastWith(all, "customTitle");
  const given = lastWith(all, "aiTitle");
  const asked = () => {
    for (const line of first) {
      try {
        const words = claudeSays.isOfUse(line.slice(0, 160)) ? claudeSays.readLine(line).find(({ asks }) => asks)?.asks.text : "";
        if (words && !words.startsWith("/")) return words;
      } catch {
        // Half a line, or a new version writes something in another way.
      }
    }
    const noted = lastWith(all, "lastPrompt");
    return noted ? textIn(noted, "lastPrompt") : "";
  };
  return { title: (own && textIn(own, "customTitle")) || (given && textIn(given, "aiTitle")) || asked(), folder: textIn(first.find((line) => line.includes('"cwd":"')) ?? "", "cwd") };
}

async function aboutCodex(file) {
  const { payload } = JSON.parse(await firstLineOf(file));
  return CODEX_BY_HAND.includes(payload.source) ? { folder: payload.cwd } : null;
}

const nameFrom = (text = "") => withoutPlaces(text).trim().split("\n")[0].trim();
/** Commands of the agents themselves, like /model, say nothing about a conversation. */
const isRequest = (text) => !!text.trim() && !/^\/[\w:-]+\s*$/.test(text);

/** The part of a request that has these words. */
function cutAround(text, words) {
  const plain = text.replace(/\s+/g, " ").trim();
  const at = Math.max(0, plain.toLowerCase().indexOf(words[0]));
  const from = at > AROUND ? plain.indexOf(" ", at - AROUND) + 1 : 0;
  return `${from ? "…" : ""}${plain.slice(from, at + 2 * AROUND)}${plain.length > at + 2 * AROUND ? "…" : ""}`;
}

const runs = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return error.code === "EPERM";
  }
};

class PastConversations {
  /** By file: what was found there when it had this size and time. */
  #about = new Map();
  #lists = new Map();

  async #folders() {
    const { CLAUDE_CONFIG_DIR, CODEX_HOME } = { ...(await loginVariables()), ...process.env };
    return { claude: CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), codex: CODEX_HOME || path.join(os.homedir(), ".codex") };
  }

  /** The requests of a list by conversation, the newest last. It is read again only when it has changed. */
  async #asked(file, read) {
    const stat = await fs.promises.stat(file).catch(() => null);
    const stamp = `${stat?.size} ${stat?.mtimeMs}`;
    const known = this.#lists.get(file);
    if (known?.stamp === stamp) return known.asked;
    const asked = new Map();
    for (const line of stat ? await linesOf(file) : []) {
      const { id, at, text: all } = read(line);
      const text = withoutPlaces(all ?? "");
      if (id && isRequest(text)) asked.set(id, [...(asked.get(id) ?? []), { text, at }]);
    }
    this.#lists.set(file, { stamp, asked });
    return asked;
  }

  async #lookAt(files, about) {
    const waiting = [...files];
    const found = [];
    const next = async () => {
      for (let one = waiting.pop(); one; one = waiting.pop()) {
        const { size, mtimeMs } = (await fs.promises.stat(one.file).catch(() => null)) ?? {};
        if (!size) continue;
        let known = this.#about.get(one.file);
        if (known?.size !== size || known.mtimeMs !== mtimeMs) {
          known = { size, mtimeMs, ...(await about(one.file, size).catch(() => null)) };
          this.#about.set(one.file, known);
        }
        if (known.folder) found.push({ ...one, ...known });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    return found;
  }

  async #claude(folder) {
    const projects = path.join(folder, "projects");
    const [asked, folders] = await Promise.all([
      this.#asked(path.join(folder, "history.jsonl"), ({ sessionId: id, display: text, timestamp: at }) => ({ id, text, at })),
      list(projects),
    ]);
    const files = await Promise.all(folders.filter((one) => one.isDirectory()).map(async ({ name }) =>
      (await list(path.join(projects, name))).flatMap((one) => (CLAUDE_FILE.test(one.name) ? [{ id: one.name.slice(0, -6), file: path.join(projects, name, one.name) }] : []))));
    return (await this.#lookAt(files.flat(), aboutClaude)).map((one) => ({ agent: "Claude Code", ...one, asked: asked.get(one.id) ?? [] }));
  }

  async #codex(folder) {
    const names = new Map((await linesOf(path.join(folder, "session_index.jsonl"))).map(({ id, thread_name: name }) => [id, name]));
    const asked = await this.#asked(path.join(folder, "history.jsonl"), ({ session_id: id, text, ts }) => ({ id, text, at: ts * 1000 }));
    const files = [];
    const walk = async (at, depth) => {
      for (const one of await list(at)) {
        if (one.isDirectory() && depth < 3) await walk(path.join(at, one.name), depth + 1);
        const id = CODEX_FILE.exec(one.name)?.[1];
        // One without a name and without a request was begun by a program.
        if (id && (names.has(id) || asked.has(id))) files.push({ id, file: path.join(at, one.name) });
      }
    };
    await walk(path.join(folder, "sessions"), 0);
    return (await this.#lookAt(files, aboutCodex)).map((one) => ({ agent: "Codex", ...one, title: names.get(one.id), asked: asked.get(one.id) ?? [] }));
  }

  /** The conversations of Claude Code that are open somewhere on this computer. */
  async #open(folder) {
    const notes = await Promise.all((await list(path.join(folder, "sessions"))).map(async ({ name }) => (await linesOf(path.join(folder, "sessions", name)))[0]));
    return new Set(notes.filter((note) => Number.isInteger(note?.pid) && runs(note.pid)).map(({ sessionId }) => sessionId));
  }

  /** All of them, the newest first. */
  async #all({ claude, codex }) {
    return (await Promise.all([this.#claude(claude), this.#codex(codex)])).flat()
      .map(({ agent, id, title, folder, mtimeMs, asked }) => ({ agent, id, title: nameFrom(title || asked[0]?.text), folder, at: asked.at(-1)?.at ?? mtimeMs, asked }))
      .filter(({ title }) => title)
      .sort((a, b) => b.at - a.at);
  }

  /**
   * The newest ones that have all these words: in their name, in the name of their folder, or in what somebody has asked
   * there. `openIn` has the sessions of Tron where one is open already.
   */
  async find(words = "", openIn = new Map(), most = MOST) {
    const folders = await this.#folders();
    const [all, open] = await Promise.all([this.#all(folders), this.#open(folders.claude)]);
    const wanted = String(words).toLowerCase().split(/\s+/).filter(Boolean);
    const found = [];
    for (const { asked, ...one } of all) {
      const name = `${one.title} ${path.basename(one.folder)} ${one.agent}`.toLowerCase();
      const missing = wanted.filter((word) => !name.includes(word));
      const texts = missing.length ? asked.map(({ text }) => text.toLowerCase()) : [];
      if (!missing.every((word) => texts.some((text) => text.includes(word)))) continue;
      const said = missing.length ? (asked.findLast((_, i) => missing.every((word) => texts[i].includes(word))) ?? asked.findLast((_, i) => texts[i].includes(missing[0]))) : undefined;
      const session = openIn.get(one.id);
      found.push({ ...one, title: one.title.slice(0, LONGEST_TITLE), ...(said && { said: cutAround(said.text, missing) }), ...(session ? { openIn: session } : open.has(one.id) && { isElsewhere: true }) });
      if (found.length === most) break;
    }
    // Claude Code finds a conversation from any folder, and its own may be gone.
    return Promise.all(found.map(async (one) => ({ ...one, folder: (await isFolder(one.folder)) ? one.folder : os.homedir() })));
  }
}

const REFERENCE = new RegExp(`^conversation:(claude|codex):(${ID})(:copy)?$`, "i");
/** The line that goes on with a conversation, from how a page names it. Null for everything else. */
function lineOf(reference) {
  const [, agent, id, copy] = REFERENCE.exec(reference ?? "") ?? [];
  if (!id) return null;
  return agent === "codex" ? `codex resume ${id}` : `claude --resume ${id}${copy ? " --fork-session" : ""}`;
}

module.exports = { PastConversations, lineOf };
