// The agent runs a command in the person's terminal, where they see it, and reads what it printed.
//
// At the prompt of a shell that prints Tron's markers it types nothing but the command. Anywhere else, like over SSH,
// it adds a marker of its own behind it, which the screen does not show.
const { BlockCapture, ExecCapture, WAITS } = require("./execOutput.cjs");
const { whenStarted } = require("./shellStart.cjs");

/** Without new output for this long the program waits for input, and the agent can answer it. */
const QUIET_MS = 8_000;
const LONGEST_MS = 120_000;

const INTERRUPT = "\x03";
const WINDOWS = process.platform === "win32";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** PowerShell draws its prompt before it reads, and loses the Return of what comes in between. */
const CALM_MS = 150;
const NOT_CALM_MS = 3_000;
const calm = (shell) =>
  new Promise((resolve) => {
    let quiet;
    const done = () => {
      listener.dispose();
      clearTimeout(quiet);
      clearTimeout(longest);
      resolve();
    };
    const again = () => {
      clearTimeout(quiet);
      quiet = setTimeout(done, CALM_MS);
    };
    const listener = shell.onData(again);
    const longest = setTimeout(done, NOT_CALM_MS);
    again();
  });

/** Several lines are one command only as a paste, and a paste cannot hold the sequence that ends it. */
const pasted = (text) => `\x1b[200~${text.replaceAll("\x1b", "").replace(/\r?\n/g, "\r")}\x1b[201~`;

/** The command with a marker behind it that says its exit code. On a line of its own after a last line like EOF. */
function marked(command, sentinel, { powershell, speaks, atPrompt } = {}) {
  const next = command.includes("\n") ? "\n" : "; ";
  if (!powershell) return `${command}${next}printf '\\n${sentinel}%d\\n' $?`;
  // $LASTEXITCODE is that of a program, and there may not have been one yet.
  const own = `Write-Host "${sentinel}$(if($?){0}else{[Math]::Max(1,[int]$LASTEXITCODE)})"`;
  // Another shell runs inside, here or behind an ssh. PowerShell says True or False to this, the others a number.
  const inside = `echo "${sentinel}$?"`;
  return `${command}${next}${speaks && !atPrompt ? inside : own}`.replace(/\r?\n/g, "\r");
}

class VisibleCommands {
  /** Sessions where an earlier command still runs. */
  #occupied = new Set();
  #find;

  /** `find(sessionId)` gives the session's shell, a way to type into it, its output on screen and what it says of its prompt. */
  constructor(find) {
    this.#find = find;
  }

  /** `running`: the command goes on, or waits for input. */
  async run(sessionId, command) {
    const session = this.#find(sessionId);
    if (!session) return { stdout: "", exitCode: 1, running: false, error: "No PTY session found" };
    const { shell, type, prompt } = session;
    await whenStarted(session.output, prompt);
    if (this.#occupied.delete(sessionId) && !prompt?.atPrompt) {
      type(INTERRUPT);
      await wait(500);
    }
    if (prompt?.powershell) await calm(shell);

    const text = command.replace(/[\r\n]+$/, "");
    const lines = /[\r\n]/.test(text);
    const plain = prompt?.atPrompt && (!lines || prompt.takesPastes);
    const sentinel = `__TRON_DONE_${Math.random().toString(36).slice(2, 8)}__`;
    if (!plain) session.output?.hideMarkers(true);
    session.output?.says.agentTypes();

    // Whatever was typed at the prompt goes first. Twice, because a prompt still being drawn can swallow the first.
    const clear = prompt?.powershell && WINDOWS ? "\x1b" : "\x15";
    type(clear);
    await wait(30);
    type(clear);
    await wait(30);

    return new Promise((resolve) => {
      const capture = plain ? new BlockCapture() : new ExecCapture(sentinel);
      let done = false;
      let quiet = null;
      const finish = (exitCode, running) => {
        if (done) return;
        done = true;
        listener.dispose();
        clearTimeout(quiet);
        clearTimeout(longest);
        if (running) this.#occupied.add(sessionId);
        else this.#occupied.delete(sessionId);
        if (!plain) this.#find(sessionId)?.output?.hideMarkers(false);
        if (capture.leftBehind) type(INTERRUPT);
        resolve({ stdout: capture.output, exitCode, running });
      };
      const listenQuietly = () => {
        clearTimeout(quiet);
        quiet = setTimeout(() => capture.text && finish(WAITS, true), QUIET_MS);
      };
      const listener = shell.onData((data) => {
        const exitCode = capture.add(data);
        listenQuietly();
        if (exitCode !== null) finish(exitCode, !!capture.waits);
      });
      const longest = setTimeout(() => finish(WAITS, true), LONGEST_MS);
      if (plain) type(`${lines ? pasted(text) : text}\r`);
      else type(`${marked(text, sentinel, prompt)}\r`);
      listenQuietly();
    });
  }
}

module.exports = { VisibleCommands };
