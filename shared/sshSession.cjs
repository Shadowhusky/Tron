// A shell on another computer, reached over SSH. Where the other end allows it (see sshKeeper.cjs), that shell outlives
// the connection: it goes on while nobody is connected, and `connect` comes back to it.
const path = require("node:path");
const { StringDecoder } = require("node:string_decoder");
const connections = require("./connections.cjs");
const project = require("./project.cjs");
const { ServerDisk } = require("./serverDisk.cjs");
const { completeOver, existsOver } = require("./shellWords.cjs");
const { waysIn } = require("./sshAuth.cjs");
const { execOver } = require("./sshExec.cjs");
const { openKept } = require("./sshKeeper.cjs");

const READY_MS = 10_000;
const OPEN_MS = 15_000;
const ASK_MS = 5_000;
/** So long the end of a shell may take. */
const HEARD_MS = 2_000;
/** A program draws everything again when its size changes. One that is busy has to see both sizes. */
const REDRAW_MS = 100;

function friendly(err, { username, host, port, authMethod, privateKeyPath }) {
  const msg = err.message || "";
  if (/All configured authentication methods failed/i.test(msg)) {
    if (authMethod === "password") return `Authentication failed — incorrect password for ${username}@${host}`;
    if (authMethod === "key") return `Authentication failed — the server rejected the private key for ${username}@${host}. Check that the key is authorized and the passphrase is correct.`;
    if (authMethod === "agent") return `Authentication failed — SSH agent has no key accepted by ${host}. Make sure your agent has the correct key loaded.`;
    return `Authentication failed for ${username}@${host}`;
  }
  if (/ECONNREFUSED/i.test(msg)) return `Connection refused — ${host}:${port || 22} is not accepting SSH connections`;
  if (/ENOTFOUND|getaddrinfo/i.test(msg)) return `Host not found — could not resolve "${host}"`;
  if (/ETIMEDOUT|timed? ?out/i.test(msg)) return `Connection timed out — ${host}:${port || 22} did not respond`;
  if (/EHOSTUNREACH/i.test(msg)) return `Host unreachable — cannot reach ${host}`;
  if (/ECONNRESET/i.test(msg)) return `Connection reset by ${host}`;
  if (/no such file|ENOENT/i.test(msg) && authMethod === "key") return `Private key file not found: ${privateKeyPath}`;
  return msg;
}

/** The usual shell of a connection, which ends with it. */
function openPlain(client, { cols, rows }) {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => {
      reject(new Error("SSH connection timed out"));
      client.end();
    }, OPEN_MS);
    const opened = (error, channel) => {
      clearTimeout(late);
      if (error) return reject(error);
      resolve({
        pid: null,
        isNew: true,
        goesOn: false,
        from: 0,
        listen(hear) {
          let code = null;
          for (const stream of [channel, channel.stderr]) stream.on("data", (data) => hear("bytes", data));
          channel.on("error", () => {}).on("exit", (exit) => (code = exit ?? 1)).on("close", () => hear("end", code));
        },
        write: (text) => channel.write(text),
        resize: (cols, rows) => channel.setWindow(rows, cols, rows * 16, cols * 8),
        pause: () => channel.pause(),
        resume: () => channel.resume(),
        end: () => channel.close(),
      });
    };
    try {
      client.shell({ term: "xterm-256color", cols, rows }, opened);
    } catch (error) {
      opened(error);
    }
  });
}

let nextPid = -1000;
/** Computers that end the whole connection when a program is started on them, as some routers do. */
const onlyShells = new Set();
const HANG_UP_MS = 300;
/** Whether the other end hangs up. That can take a moment longer than its answer. */
const isOver = (client) =>
  client.isOver || new Promise((resolve) => {
    const late = setTimeout(resolve, HANG_UP_MS, false);
    client.once("close", () => (clearTimeout(late), resolve(true)));
  });

/** Looks like a shell of node-pty to everybody else. */
class SSHSession {
  pid = nextPid--;
  cols = 80;
  rows = 24;
  #client = connections.newClient();
  #shell = null;
  #abandoned = false;
  #paused = false;
  /** Bytes of the output that were read here, and the start of a letter whose end is still to come. */
  #seen = 0;
  #decoder = new StringDecoder("utf8");
  #outlives = false;
  #there = null;
  #disk = null;
  /** The first output can arrive before anyone listens, and so can the end of a shell that ended while nobody was there. */
  #early = "";
  #ending = null;
  #dataListeners = [];
  #exitListeners = [];
  #cwd = null;
  #info = null;

  get connected() {
    return this.#shell !== null;
  }
  get sshClient() {
    return this.#client;
  }
  /** The number of the shell at the other end, and whether it prints Tron's marks around its commands. Null when nobody knows it. */
  get shellThere() {
    return this.#there;
  }
  /** The shell there for whoever reads along with an agent in it. Null without one that is kept: some computers end the connection when anything else is started on them. */
  get reads() {
    return this.#there ? { pid: this.#there.pid, disk: (this.#disk ??= new ServerDisk(this)) } : null;
  }
  /** Its name, once somebody has asked for the system. */
  get loginShell() {
    return this.#info?.shell ?? null;
  }
  /** The connection is gone and the shell is not. */
  get isAway() {
    return this.#outlives && !this.#shell;
  }

  /** Gives up at once, also while the host has not answered yet. */
  abandon() {
    this.#abandoned = true;
    this.#client.destroy();
  }

  /** Asks the host for an answer now. Without one in time the connection is lost. */
  check(within) {
    if (this.connected) connections.check(this.#client, within);
  }

  /**
   * Opens a shell, or comes back to the one that goes by the name `keepAs`. `goesOn`: its output continues where it was,
   * for the same listeners. Without that nobody listens any more. When it is not `isNew` either, everything comes that is
   * left of its output, also what was here before.
   */
  async connect(config, cols, rows, { profiles = [], keepAs, token } = {}) {
    const isBack = this.isAway;
    if (!isBack) [this.cols, this.rows] = [cols, rows];
    this.#abandoned = false;
    const where = `${config.host}:${config.port || 22}`;
    const size = { cols: this.cols, rows: this.rows };
    const canKeep = !!keepAs && !onlyShells.has(where);
    await this.#signIn(config, profiles);
    const kept = canKeep ? await openKept(this.#client, { id: keepAs, seen: isBack ? this.#seen : null, cwd: config.cwd, token, ...size }) : null;
    const plain = () => openPlain(this.#client, size);
    const shell = kept ?? (await plain().catch(async (error) => {
      if (!canKeep || this.#abandoned || !(await isOver(this.#client))) throw error;
      onlyShells.add(where);
      await this.#signIn(config, profiles);
      return plain();
    }));
    this.#attach(shell, !!kept);
    return { isNew: shell.isNew, goesOn: shell.goesOn };
  }

  async #signIn(config, profiles) {
    const trust = connections.verify(config, profiles);
    config.fingerprint = trust.pin;
    if (config.authMethod === "password" && !config.password) throw new Error("No saved password. Open SSH Connection and enter a password.");
    const way = await waysIn(config);
    if (this.#abandoned) throw new Error("SSH connection closed before the shell opened.");
    const client = (this.#client = connections.newClient());
    await new Promise((resolve, reject) => {
      const late = setTimeout(() => {
        reject(new Error("SSH connection timed out"));
        client.end();
      }, OPEN_MS);
      const fail = (message) => {
        clearTimeout(late);
        reject(new Error(trust.error() || message));
      };
      client.on("ready", () => {
        clearTimeout(late);
        resolve();
      });
      client.on("error", (error) => {
        const why = way.whyNot(error);
        if (why) fail(friendly(why, config));
      });
      client.on("close", () => {
        client.isOver = true;
        fail("SSH connection closed before the shell opened.");
        // The shell closes after it, once everything that arrived has been read.
        if (client === this.#client) this.#shell?.resume();
      });
      try {
        client.connect({
          ...trust.options,
          host: config.host,
          port: config.port || 22,
          username: config.username,
          readyTimeout: READY_MS,
          keepaliveInterval: 15_000,
          keepaliveCountMax: 3,
          ...way.options,
        });
      } catch (error) {
        clearTimeout(late);
        reject(error);
      }
    });
  }

  #attach(shell, keeps) {
    const client = this.#client;
    if (!shell.goesOn) {
      this.#seen = shell.from;
      this.#decoder = new StringDecoder("utf8");
      this.#paused = false;
      this.#dataListeners = [];
      this.#exitListeners = [];
      if (!shell.isNew) [this.cols, this.rows] = [shell.cols, shell.rows];
    }
    this.#outlives = keeps;
    this.#shell = shell;
    this.#ending = null;
    this.#there = shell.pid ? { pid: shell.pid, tells: shell.tells } : null;
    if (!shell.isNew && !shell.goesOn && shell.from) {
      shell.resize(this.cols - 1, this.rows);
      setTimeout(() => this.#shell === shell && shell.resize(this.cols, this.rows), REDRAW_MS);
    }
    if (this.#paused) shell.pause();
    shell.listen((what, about) => {
      if (what === "bytes") {
        this.#seen += about.length;
        return this.#print(this.#decoder.write(about));
      }
      if (what === "state") return this.#print(about.toString());
      // Without a word from the shell the connection went first, unless its keeper was ended there.
      const lost = about === null && client.isOver === true;
      if (this.#shell === shell) this.#shell = null;
      client.end();
      if (!lost) this.#outlives = false;
      const ending = { exitCode: about ?? 0, lost, goesOn: this.#outlives };
      if (!this.#exitListeners.length) this.#ending = ending;
      for (const listener of this.#exitListeners) listener(ending);
    });
  }

  #print(text) {
    if (!text) return;
    if (!this.#dataListeners.length) this.#early += text;
    else for (const listener of this.#dataListeners) listener(text);
  }

  onData(listener) {
    this.#dataListeners.push(listener);
    const early = this.#early;
    this.#early = "";
    if (early) listener(early);
    return { dispose: () => void (this.#dataListeners = this.#dataListeners.filter((one) => one !== listener)) };
  }

  /** `lost`: the connection went, and nobody ended the shell. `goesOn`: it goes on there. */
  onExit(listener) {
    this.#exitListeners.push(listener);
    const ending = this.#ending;
    this.#ending = null;
    if (ending) queueMicrotask(() => listener(ending));
    return { dispose: () => void (this.#exitListeners = this.#exitListeners.filter((one) => one !== listener)) };
  }

  write(text) {
    this.#shell?.write(text);
  }

  resize(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.#shell?.resize(cols, rows);
  }

  pause() {
    this.#paused = true;
    this.#shell?.pause();
  }

  resume() {
    this.#paused = false;
    this.#shell?.resume();
  }

  /** Ends the shell. */
  kill() {
    this.#outlives = false;
    this.leave();
  }

  /** Ends the connection. A shell that can do without one goes on. */
  leave() {
    const [shell, client] = [this.#shell, this.#client];
    this.#shell = null;
    if (!shell || this.#outlives) return client.end();
    // Its end ends the connection. The other way round it might never hear that it is over.
    shell.end();
    setTimeout(() => client.end(), HEARD_MS).unref();
  }

  /** Runs a command where nobody sees it, and hands `input` to it. */
  exec(command, timeout, input) {
    // Scripts that look for the shell of this connection would not find one that outlives it.
    const told = this.#there && command.startsWith("sh -c ") ? `env TRON_SHELL=${this.#there.pid} ${command}` : command;
    return execOver(this.#client, told, timeout, input);
  }

  async getCwd() {
    const ask = async (command) => (await this.exec(command, ASK_MS)).stdout.trim().split("\n").pop();
    try {
      // csh can't read the first one.
      this.#cwd = (await ask(project.folderCommand)) || (await ask("pwd")) || this.#cwd;
    } catch {
      // The last answer has to do.
    }
    return this.#cwd;
  }

  async getSystemInfo() {
    if (this.#info) return this.#info;
    try {
      const [platform, arch, shell, release] = (await Promise.all(["uname -s", "uname -m", "echo $SHELL", "uname -r"].map((command) => this.exec(command, ASK_MS)))).map(({ stdout }) => stdout.trim());
      return (this.#info = { platform: platform.toLowerCase() || "linux", arch: arch || "unknown", shell: path.basename(shell || "bash"), release: release || "unknown" });
    } catch {
      return { platform: "linux", arch: "unknown", shell: "bash", release: "unknown" };
    }
  }

  getCompletions(prefix) {
    return completeOver((command) => this.exec(command, ASK_MS), prefix).catch(() => []);
  }

  /** Null when nobody could be asked. */
  checkCommand(command) {
    return existsOver((line) => this.exec(line, 8_000), command).catch(() => null);
  }
}

module.exports = { SSHSession };
