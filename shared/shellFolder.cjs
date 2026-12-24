// Which folder a shell is in, and whether it waits at its prompt.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const { promisify } = require("node:util");

/** How long a shell may take to answer an Enter, and when its answer counts as complete. A new one starts first. */
const ANSWER_MS = 500;
const START_MS = 3000;
const QUIET_MS = 60;
const LOOK_MS = 10;

const MARKER = "\x1b]1337;Tron";
const PASTES = "\x1b[?2004";

/** What it knows holds only for as long as nothing has happened in the shell that could change it. */
class ShellFolder {
  /** Only shells that print Tron's markers say so, and no program that runs in them. */
  atPrompt = false;
  /** Whether several lines can be pasted as one piece. */
  takesPastes = false;
  /** Whether it has said so once, so that its silence means that something else runs there. */
  speaks = false;
  /** Whether it was started to do so. */
  tells;
  #blockEnd;
  #lookUp;
  #known = null;
  /** What the shell said last, or where it was started. The best guess where the system does not know either. */
  #last;
  /** The shell itself said so at its prompt, see `TronBlockEnd` in shellScripts.cjs. */
  #told = false;
  /** Whether that is to be expected after the next Enter: "starting" until it has happened once. */
  #tells;
  #startedAt = Date.now();
  #enteredAt = 0;
  #printedAt = 0;
  #looking = null;

  constructor(pid, lookUp, { tells = false, startedIn = null, powershell = false } = {}) {
    // Text that only looks like a message of the shell does not know its process id.
    this.#blockEnd = `\x1b]1337;TronBlockEnd;${pid};`;
    this.#lookUp = lookUp;
    this.tells = tells;
    this.#tells = tells && "starting";
    this.#last = startedIn;
    this.powershell = powershell;
  }

  /** Plain text waits for an Enter and changes nothing. */
  typed(data) {
    if (!/[\x00-\x1f\x7f]/.test(data)) return;
    this.#forget();
    if (/[\r\n]/.test(data)) this.#enteredAt = Date.now();
  }

  printed(text) {
    this.#printedAt = Date.now();
    if (text.includes(MARKER)) {
      const prompt = text.lastIndexOf(`${MARKER}Prompt\x07`);
      const start = text.lastIndexOf(`${MARKER}BlockStart;`);
      if (prompt !== start) this.atPrompt = prompt > start;
      this.speaks ||= prompt >= 0;
    }
    if (text.includes(PASTES)) this.takesPastes = text[text.lastIndexOf(PASTES) + PASTES.length] === "h";
    if (text.includes(this.#blockEnd)) this.#hear(text);
    else if (!this.#told) this.#forget();
  }

  /** Where the shell was at its last prompt, or where it was started. */
  get last() {
    return this.#last;
  }

  /** Right after an Enter the shell gets a moment to do what it was told. */
  async get() {
    while (this.#known === null && this.#isAnswering()) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    if (this.#known !== null) return this.#known;
    // Something else reads what is typed.
    if (this.#enteredAt) this.#tells = false;
    const looking = (this.#looking ??= Promise.resolve(this.#lookUp()).then((folder) => this.#asTold(folder)));
    const folder = await looking;
    if (this.#looking === looking) {
      this.#looking = null;
      this.#known = folder;
    }
    return this.#known ?? folder ?? this.#last;
  }

  /** The system knows only the real place of a folder. In a linked one the name that the shell has for it stays. */
  async #asTold(folder) {
    const last = this.#last;
    if (!folder || !last || folder === last) return folder;
    return (await fs.promises.realpath(last).catch(() => null)) === folder ? last : folder;
  }

  #hear(text) {
    const [, , folder] = text.slice(text.lastIndexOf(this.#blockEnd) + this.#blockEnd.length).split("\x07", 1)[0].split(";");
    this.#forget();
    if (!folder) return;
    try {
      this.#known = this.#last = decodeURIComponent(folder);
      this.#told = true;
      this.#tells = true;
      this.#enteredAt = 0;
    } catch {
      // Not UTF-8.
    }
  }

  #forget() {
    this.#known = null;
    this.#told = false;
    this.#looking = null;
  }

  #isAnswering() {
    const now = Date.now();
    if (this.#tells === "starting" && this.#enteredAt && now - this.#startedAt < START_MS) return true;
    const answered = !this.#tells && this.#printedAt >= this.#enteredAt && now - this.#printedAt > QUIET_MS;
    return now - this.#enteredAt < ANSWER_MS && !answered;
  }
}

/** The last prompt of PowerShell ("PS C:\path>") or cmd.exe ("C:\path>"). */
function folderInPrompt(printed) {
  const lines = printed.split("\n").slice(-20).reverse();
  for (const line of lines) {
    const plain = line.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[a-zA-Z]|\x1b[^[\]]/g, "").trim();
    const folder = plain.match(/^(?:PS\s+)?([A-Z]:\\[^>]*?)>$/i)?.[1];
    if (folder) return folder;
  }
  return null;
}

/** Asks the system. PowerShell keeps its folder to itself, so on Windows the last prompt in `printed` has to do. */
async function lookUpFolder(pid, printed) {
  try {
    if (process.platform === "win32") return folderInPrompt(printed());
    if (process.platform === "linux") return await fs.promises.readlink(`/proc/${pid}/cwd`);
    // Without a language, as after a start from the Dock, lsof writes é as \xc3\xa9.
    const env = { ...process.env, LC_ALL: "en_US.UTF-8" };
    const { stdout } = await promisify(execFile)("lsof", ["-a", "-d", "cwd", "-Fn", "-p", String(pid)], { env });
    return stdout.split("\n").find((line) => line.startsWith("n"))?.slice(1) || null;
  } catch {
    return null;
  }
}

/** The program that has a terminal, or null when nobody can tell: on Windows node-pty gives the name of the terminal. */
const programIn = (shell) => (process.platform === "win32" ? null : shell?.process || null);

module.exports = { ShellFolder, folderInPrompt, lookUpFolder, programIn };
