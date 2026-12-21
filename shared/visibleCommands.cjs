// The agent runs a command in the person's terminal, where they see it, and reads what it printed.
const { cleanExecCapture, ExecCapture } = require("./execOutput.cjs");

/** Without new output for this long the program waits for input, and the agent can answer it. */
const QUIET_MS = 8_000;
const LONGEST_MS = 120_000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class VisibleCommands {
  /** Sessions where an earlier command still runs. */
  #occupied = new Set();
  #find;

  /** `find(sessionId)` gives the session's shell, a way to type into it and its output on screen. */
  constructor(find) {
    this.#find = find;
  }

  async run(sessionId, command) {
    const session = this.#find(sessionId);
    if (!session) return { stdout: "", exitCode: 1, error: "No PTY session found" };
    const { shell, type } = session;
    if (this.#occupied.delete(sessionId)) {
      type("\x03");
      await wait(500);
    }

    const sentinel = `__TRON_DONE_${Math.random().toString(36).slice(2, 8)}__`;
    const windows = process.platform === "win32";
    const wrapped = windows
      ? `${command}; Write-Host "${sentinel}$LASTEXITCODE"`
      : `${command}; printf '\\n${sentinel}%d\\n' $?`;
    session.output?.hideMarkers(true);

    // Whatever was typed at the prompt goes first. Twice, because a prompt still being drawn can swallow the first.
    const clear = windows ? "\x1b" : "\x15";
    type(clear);
    await wait(30);
    type(clear);
    await wait(30);

    return new Promise((resolve) => {
      const capture = new ExecCapture(sentinel);
      let done = false;
      let quiet = null;
      const finish = (exitCode, stillRunning) => {
        if (done) return;
        done = true;
        listener.dispose();
        clearTimeout(quiet);
        clearTimeout(longest);
        if (stillRunning) this.#occupied.add(sessionId);
        else this.#occupied.delete(sessionId);
        this.#find(sessionId)?.output?.hideMarkers(false);
        resolve({ stdout: cleanExecCapture(capture.text, sentinel), exitCode });
      };
      const listenQuietly = () => {
        clearTimeout(quiet);
        quiet = setTimeout(() => capture.text && finish(124, true), QUIET_MS);
      };
      const listener = shell.onData((data) => {
        const exitCode = capture.add(data);
        listenQuietly();
        if (exitCode !== null) finish(exitCode, false);
      });
      const longest = setTimeout(() => finish(124, true), LONGEST_MS);
      type(wrapped + "\r");
      listenQuietly();
    });
  }
}

module.exports = { VisibleCommands };
