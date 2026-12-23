// People's files, for the agent, the editor and lists of folders: on this computer, or where an SSH connection leads.
// Used by the Electron main process and by the web host.
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { applyEdit, nearest } = require("./fileEdit.cjs");
const leads = require("./leads.cjs");
const { KEEP, keepHere, nameFor } = require("./pasted.cjs");
const { NOT_LISTED } = require("./project.cjs");

const MB = 1024 * 1024;
/** Nobody edits a bigger file, and nothing would be gained by reading one in one go. */
const MOST = 20 * MB;
const MOST_FOUND = 50;
const MOST_SEARCHED = 2 * MB;
const SEARCH_MS = 10_000;
const LONGEST_LINE = 150;
/** A photo can take minutes over a slow connection. */
const KEEP_MS = 10 * 60_000;

const sizeOf = (bytes) => (bytes < MB ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 * MB ? `${Math.round(bytes / MB)} MB` : `${(bytes / 1024 / MB).toFixed(1)} GB`);
const tooBig = (file, size, most) => new Error(`${file} is too big to open: ${sizeOf(size)}, and the limit is ${sizeOf(most)}.`);

/** A file keeps its encoding. On Windows many programs write UTF-16, or a mark before UTF-8. */
function decode(bytes) {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
  const encoding = wide ? "utf16le" : "utf8";
  const all = bytes.toString(encoding);
  const mark = all.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = all.slice(mark.length);
  const as = { encoding, mark };
  return { text, as, lossy: (wide && bytes.length % 2 === 1) || (text.includes("\uFFFD") && !encode(text, as).equals(bytes)) };
}
const encode = (text, { encoding, mark }) => Buffer.from(mark + text.replace(/^\uFEFF/, ""), encoding);
const PLAIN = { encoding: "utf8", mark: "" };

/** A path without a start would begin wherever this process happens to be. */
function full(file) {
  const named = String(file).replace(/^~(?=$|[/\\])/, () => os.homedir());
  if (!path.isAbsolute(named)) throw new Error(`The full path of ${file} is needed.`);
  return named;
}

/** Does the work for each of `items`, a few at a time, until `enough` says so. */
async function each(items, work, enough) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !enough()) await work(items[next], next++);
  };
  await Promise.all(Array.from({ length: 16 }, worker));
}

/** The lines that a text is in, or begins in when it has several. */
function linesWith(query, text) {
  const found = [];
  let line = 1;
  let start = 0;
  for (let at = text.indexOf(query); at >= 0 && found.length < MOST_FOUND; at = text.indexOf(query, start)) {
    for (let next = text.indexOf("\n", start); next >= 0 && next < at; next = text.indexOf("\n", start)) {
      start = next + 1;
      line++;
    }
    const end = text.indexOf("\n", at);
    found.push({ line, content: text.slice(start, end < 0 ? undefined : end).trim().slice(0, LONGEST_LINE) });
    if (end < 0) break;
    start = end + 1;
    line++;
  }
  return found;
}

const here = {
  names: path,

  async read(file, most) {
    const at = full(file);
    const about = await fs.stat(at);
    if (about.isDirectory()) throw new Error(`${file} is a folder.`);
    // Reading a pipe would wait for somebody to write into it.
    if (!about.isFile()) throw new Error(`${file} is not a file that can be read.`);
    if (about.size > most) throw tooBig(file, about.size, most);
    return decode(await fs.readFile(at));
  },

  async write(file, text) {
    const at = full(file);
    const about = await fs.stat(at).catch(() => null);
    const before = about?.isFile() && about.size <= MOST ? await fs.readFile(at).catch(() => null) : null;
    const folder = path.dirname(at);
    if (!about && !(await fs.stat(folder).catch(() => null))) await fs.mkdir(folder, { recursive: true });
    try {
      await fs.writeFile(at, encode(text, before ? decode(before).as : PLAIN));
    } catch (error) {
      // On a full disk only a part of the new text is there now, or nothing.
      if (before) await fs.writeFile(at, before).catch(() => {});
      throw error;
    }
    return !!about;
  },

  async list(folder) {
    const at = full(folder);
    const entries = await fs.readdir(at, { withFileTypes: true });
    const leadsToFolder = (name) => fs.stat(path.join(at, name)).then((to) => to.isDirectory(), () => false);
    const contents = entries.map(async (entry) => ({
      name: entry.name,
      isDirectory: entry.isDirectory() || (entry.isSymbolicLink() && (await leadsToFolder(entry.name))),
    }));
    return { path: at, contents: await Promise.all(contents) };
  },

  /** The nearest first. What takes longer than anybody waits is left out, and `cut` says so. */
  async search(folder, query) {
    const root = full(folder);
    const wanted = Buffer.from(query);
    const until = Date.now() + SEARCH_MS;
    const results = [];
    const late = () => Date.now() > until;
    // Most of it is no text of people, and macOS asks them about parts of it.
    const leftOut = (at, name) => NOT_LISTED.includes(name) || (name === "Library" && at === os.homedir());
    let level = [root];
    await fs.readdir(root);
    while (level.length && results.length < MOST_FOUND && !late()) {
      const folders = level.map(() => []);
      const files = level.map(() => []);
      await each(level, async (at, i) => {
        for (const entry of await fs.readdir(at, { withFileTypes: true }).catch(() => [])) {
          if (leftOut(at, entry.name)) continue;
          (entry.isDirectory() ? folders : files)[i].push(path.join(at, entry.name));
        }
      }, late);
      const found = [];
      let count = 0;
      await each(files.flat(), async (file, i) => {
        const about = await fs.stat(file).catch(() => null);
        if (!about?.isFile() || about.size > MOST_SEARCHED) return;
        const bytes = await fs.readFile(file).catch(() => null);
        if (!bytes?.includes(wanted) || bytes.includes(0)) return;
        found[i] = linesWith(query, bytes.toString()).map((match) => ({ file, ...match }));
        count += found[i].length;
      }, () => late() || results.length + count >= MOST_FOUND);
      results.push(...found.filter(Boolean).flat());
      level = folders.flat();
    }
    return { results: results.slice(0, MOST_FOUND), cut: late() };
  },

  follow: (asked) => leads.follow(asked),
  named: (asked) => leads.named(asked),
  keep: keepHere,
};

/** One word for any shell. Fish reads a backslash in single quotes, so it stands outside of them, like the quote itself. */
const quoted = (word) => `'${String(word).replace(/['\\]/g, "'\\$&'")}'`;

// What runs at the other end: in one line, for shells that take no other, and as much of it as every system has.
// What the start-up files of a shell print comes before the mark. Messages are in English, to be told apart.
const BEGIN = `LC_ALL=C; export LC_ALL; echo "$1"; case $2 in "~" | "~/"*) at=$HOME\${2#"~"} ;; *) at=$2 ;; esac; size() { wc -c < "$1" | tr -d " "; }; `;
const ENTER = `cd "$at" 2>/dev/null || { ls "$at/." >/dev/null; exit 1; }; `;
const READ = `[ -e "$at" ] || { ls -d "$at" >/dev/null; exit 1; }; [ ! -d "$at" ] || { echo "$at is a folder." >&2; exit 1; }; [ -f "$at" ] || { echo "$at is not a file that can be read." >&2; exit 1; }; has=$(size "$at"); [ "$has" ] || exit 1; echo "$has"; [ "$has" -gt "$3" ] || cat "$at"`;
/** All of it has to arrive before the old text goes. If the disk is full, that comes back. */
const WRITE = `new=$(mktemp) || exit 1; old=; trap 'rm -f "$new" "$old"' EXIT; cat > "$new" || exit 1; [ "$(size "$new")" -eq "$3" ] || { echo "The connection broke off." >&2; exit 1; }; there=; [ ! -e "$at" ] || there=already; if [ -f "$at" ] && [ -r "$at" ] && [ "$(size "$at")" -le ${MOST} ]; then old=$(mktemp) && cat "$at" > "$old" || exit 1; fi; [ "$there" ] || mkdir -p "$(dirname "$at")" || exit 1; cat "$new" > "$at" || { [ ! "$old" ] || cat "$old" > "$at"; exit 1; }; echo "written $there"`;
const LIST = `${ENTER}printf "%s\\0" "$PWD"; for f in * .*; do case $f in . | ..) continue ;; esac; if [ -d "$f" ]; then printf "%s/\\0" "$f"; elif [ -e "$f" ] || [ -L "$f" ]; then printf "%s\\0" "$f"; fi; done`;
const SEARCH = `${ENTER}printf "%s\\n" "$PWD"; text=I; echo x | grep -qI x 2>/dev/null || text=; find . \\( ${NOT_LISTED.map((name) => `-name "${name}"`).join(" -o ")} \\) -prune -o -type f -size -${(2 * MOST_SEARCHED) / 1024 + 1} -exec grep -nHF$text -e "$3" {} + 2>/dev/null | cut -c 1-1000 | head -n ${MOST_FOUND}`;

/** `exec` runs a command at the other end, and hands `input` to it. */
const there = (exec) => {
  async function run(script, file, { word = "", words = [word], input, timeout } = {}) {
    if (!/^(\/|~($|\/))/.test(file)) throw new Error(`The full path of ${file} is needed.`);
    const mark = randomUUID();
    let said;
    try {
      said = await exec(`sh -c ${[BEGIN + script, "tron", mark, file, ...words].map(quoted).join(" ")}`, timeout, input);
    } catch (error) {
      // Time is up. What was found until then is worth something.
      if (script !== SEARCH || !error.stdout?.includes(mark)) throw error;
      said = { stdout: error.stdout, exitCode: 0, cut: true };
    }
    const from = said.stdout.indexOf(`${mark}\n`);
    if (said.exitCode !== 0 || from < 0) {
      const complaint = said.stderr?.trim() ?? "";
      if (from < 0 && /not recognized|not found/i.test(complaint)) throw new Error("Tron opens files over SSH only on computers with a Unix shell.");
      throw new Error(complaint.split("\n").pop() || "The connection broke off.");
    }
    return { text: said.stdout.slice(from + mark.length + 1), cut: !!said.cut };
  }

  return {
    names: path.posix,

    async read(file, most) {
      const { text: said } = await run(READ, file, { word: most });
      const start = said.indexOf("\n") + 1;
      if (+said.slice(0, start) > most) throw tooBig(file, +said.slice(0, start), most);
      const text = said.slice(start);
      return { text, lossy: text.includes("\uFFFD") };
    },

    async write(file, text) {
      const { text: said } = await run(WRITE, file, { word: Buffer.byteLength(text), input: text });
      return said.includes("already");
    },

    async list(folder) {
      const [at, ...names] = (await run(LIST, folder)).text.split("\0").slice(0, -1);
      return { path: at, contents: names.map((name) => ({ name: name.replace(/\/$/, ""), isDirectory: name.endsWith("/") })) };
    },

    async search(folder, query) {
      const word = query.split("\n").find((line) => line.trim()) ?? query;
      const { text, cut } = await run(SEARCH, folder, { word, timeout: 2 * SEARCH_MS });
      const [at, ...lines] = text.split("\n");
      const results = lines.flatMap((line) => {
        const [, name, number, content] = /^\.\/(.*?):(\d+):(.*)$/.exec(line) ?? [];
        return name ? [{ file: path.posix.join(at, name), line: +number, content: content.trim().slice(0, LONGEST_LINE) }] : [];
      });
      return { results, cut };
    },

    async follow(asked) {
      return leads.readFollowed((await run(`shift 2; ${leads.FOLLOW}`, "/", { words: leads.followWords(asked) })).text, asked);
    },

    async named({ folder, names }) {
      return leads.readNamed((await run(leads.NAMED, folder, { words: leads.namedWords({ names }), timeout: SEARCH_MS })).text);
    },

    async keep(name, bytes) {
      return (await run(KEEP, "/", { words: [bytes.length, name], input: bytes, timeout: KEEP_MS })).text.replace(/\n$/, "");
    },
  };
};

/** Names beside it that may have been meant. */
async function similar(disk, file) {
  const wanted = disk.names.basename(file).toLowerCase();
  const { contents } = await disk.list(disk.names.dirname(file)).catch(() => ({ contents: [] }));
  const isLike = (name) => name.startsWith(wanted) || (wanted.length > 3 && name.startsWith(wanted.slice(0, 4))) || disk.names.parse(name).name === wanted;
  const far = (name) => Math.abs(name.length - wanted.length);
  return contents.map(({ name }) => name).filter((name) => isLike(name.toLowerCase())).sort((a, b) => far(a) - far(b)).slice(0, 5);
}

const isMissing = (error) => error.code === "ENOENT" || /No such file/.test(error.message);

async function found(disk, file, most) {
  try {
    return await disk.read(file, most);
  } catch (error) {
    if (!isMissing(error)) throw error;
    const names = await similar(disk, file);
    throw new Error(`File not found: ${file}.${names.length ? ` Did you mean: ${names.join(", ")}?` : ""}`);
  }
}

async function inFolder(folder, look) {
  try {
    return await look();
  } catch (error) {
    throw isMissing(error) ? new Error(`Directory not found: ${folder}`) : error;
  }
}

const listed = (lines) => `${lines.length > 1 ? "lines" : "line"} ${lines.slice(0, 5).join(", ")}${lines.length > 5 ? " and so on" : ""}`;

const TOOLS = {
  async "file.readFile"(disk, { filePath, most }) {
    return { content: (await found(disk, filePath, Math.min(most || MOST, MOST))).text };
  },

  async "file.writeFile"(disk, { filePath, content }) {
    if (typeof content !== "string") throw new Error("There is no text to write.");
    return { existed: await disk.write(filePath, content) };
  },

  async "file.editFile"(disk, { filePath, search, replace, all }) {
    if (search === replace) throw new Error("The new text is the same as the old one, so nothing would change.");
    const { text, lossy } = await found(disk, filePath, MOST);
    if (lossy || text.includes("\0")) throw new Error(`${filePath} is not UTF-8 text, and saving it as that would damage it. Change it with a command instead.`);
    const edit = applyEdit(text, search, replace);
    if (!edit) {
      const meant = nearest(text, search);
      const hint = meant ? ` These lines, from line ${meant.line}, look like the ones you mean:\n${meant.text}` : "";
      throw new Error(`Search string not found in file. It has to match exactly, with every space and line end.${hint}`);
    }
    if (edit.replacements > 1 && !all) {
      throw new Error(`The search text is in the file ${edit.replacements} times (${listed(edit.lines)}), and nothing was changed. Add lines around it that make it unique, or set "replace_all": true to change every one.`);
    }
    await disk.write(filePath, edit.content);
    return { replacements: edit.replacements };
  },

  async "file.listDir"(disk, { dirPath }) {
    const { path: at, contents } = await inFolder(dirPath, () => disk.list(dirPath));
    return { path: at, contents: contents.sort((a, b) => b.isDirectory - a.isDirectory || a.name.localeCompare(b.name)) };
  },

  async "file.searchDir"(disk, { dirPath, query }) {
    if (!query) throw new Error("There is no text to look for.");
    return inFolder(dirPath, () => disk.search(dirPath, String(query)));
  },

  /** For links: how far each text leads, see leads.cjs. */
  async "file.follow"(disk, { folders, asks }) {
    return { found: await disk.follow({ folders, asks }) };
  },

  async "file.named"(disk, { folder, names }) {
    return disk.named({ folder, names });
  },
};

/**
 * `sessions` are those over SSH: the files of such a session are at the other end. What says that it belongs there
 * (`ssh`) is never looked for here instead, where the same path can be another file.
 */
function diskOf(data, sessions, onlyThere) {
  const session = data?.sessionId ? sessions.get(data.sessionId) : undefined;
  if (!session && (data?.ssh || onlyThere)) throw new Error("The computer this file is on is not connected.");
  return session ? there((command, timeout, input) => session.exec(command, timeout, input)) : here;
}

/** Does one of the jobs. */
async function answer(channel, data, sessions, onlyThere = false) {
  try {
    return { success: true, ...(await TOOLS[channel](diskOf(data, sessions, onlyThere), data)) };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/** Keeps what was pasted or dropped where the shell of a session can open it, and answers the path there. */
const keep = async (data, sessions, onlyThere) =>
  diskOf(data, sessions, onlyThere).keep(nameFor(data), data.bytes ?? Buffer.from(String(data.base64 ?? ""), "base64"));

module.exports = { answer, keep, CHANNELS: Object.keys(TOOLS), MOST };
