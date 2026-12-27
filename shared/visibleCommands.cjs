// The agent runs a command in the person's terminal, where they see it, and reads what it printed.
//
// At the prompt of a shell that prints Tron's markers it types nothing but the command. Anywhere else, like over SSH,
// it adds a marker of its own behind it, which the screen does not show.
const { BlockCapture, ExecCapture, WAITS } = require("./execOutput.cjs");
const { programsOn } = require("./programsOn.cjs");
const { sendLine, whenReady, whenStarted } = require("./shellStart.cjs");

/** Without new output for this long the program waits for input, and the agent can answer it. */
const QUIET_MS = 8_000;
/** Without any for this long it may be a pager that waits for somebody who turns the pages. */
const PAGE_MS = 1_000;
const PAGERS = /^(?:\S*\/)?(less|more|most|bat|batcat|moar|ov)(?:\s|$)/;
const FISH = /^-?(?:\S*\/)?fish(?:\s|$)/;
const LONGEST_MS = 120_000;

const INTERRUPT = "\x03";
/** So long somebody gets to answer Ctrl+C. Windows throws away what is typed before that. */
const STOPS_MS = 5_000;
const WINDOWS = process.platform === "win32";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Settles with the next output, or after this time. */
const nextOutput = (shell, ms) =>
  new Promise((resolve) => {
    const done = () => {
      listener.dispose();
      clearTimeout(timer);
      resolve();
    };
    const listener = shell.onData(done);
    const timer = setTimeout(done, ms);
  });

/** Several lines are one command only as a paste, and a paste cannot hold the sequence that ends it. */
const pasted = (text) => `\x1b[200~${text.replaceAll("\x1b", "").replace(/\r?\n/g, "\r")}\x1b[201~`;

/** The command with a marker behind it that says its exit code. On a line of its own after a last line like EOF. */
function marked(command, sentinel, { powershell, speaks, atPrompt } = {}, fish) {
  const next = command.includes("\n") ? "\n" : "; ";
  // Fish refuses a line with $? in it.
  if (!powershell) return `${command}${next}printf '\\n${sentinel}%d\\n' ${fish ? "$status" : "$?"}`;
  // $LASTEXITCODE is that of a program, and there may not have been one yet.
  const own = `Write-Host "${sentinel}$(if($?){0}else{[Math]::Max(1,[int]$LASTEXITCODE)})"`;
  // Another shell runs inside, here or behind an ssh. PowerShell says True or False to this, the others a number.
  const inside = `echo "${sentinel}$?"`;
  return `${command}${next}${speaks && !atPrompt ? inside : own}`.replace(/\r?\n/g, "\r");
}

/** How the programs were started that have a terminal. Windows does not say it. */
async function inFront(shell) {
  const programs = WINDOWS ? null : await programsOn(shell);
  return (programs ?? []).flatMap(({ isInFront, started }) => (isInFront && started ? [started] : []));
}
/** The pager that has a terminal, by its name. */
const pagerOn = async (shell) => (await inFront(shell)).map((started) => PAGERS.exec(started)?.[1]).find(Boolean);
const isFish = async (shell) => shell.loginShell === "fish" || (await inFront(shell)).some((started) => FISH.test(started));

class VisibleCommands {
  /** Sessions where an earlier command still runs. */
  #occupied = new Set();
  #find;

  /** `find(sessionId)` gives the session's shell, a way to type into it, its output on screen and what it says of its prompt. */
  constructor(find) {
    this.#find = find;
  }

  /** `running`: the command goes on, or waits for input. `pager`: it opened this one, which was closed after its first page. */
  async run(sessionId, command) {
    const session = this.#find(sessionId);
    if (!session) return { stdout: "", exitCode: 1, running: false, error: "No PTY session found" };
    const { shell, type, prompt } = session;
    await whenStarted(session.output, prompt);
    if (this.#occupied.delete(sessionId) && !prompt?.atPrompt) {
      const answered = nextOutput(shell, STOPS_MS);
      type(INTERRUPT);
      await answered;
      await wait(500);
    }

    const text = command.replace(/[\r\n]+$/, "");
    const lines = /[\r\n]/.test(text);
    if (prompt?.powershell || (lines && prompt?.atPrompt)) await whenReady(session);
    const plain = prompt?.atPrompt && (!lines || prompt.takesPastes);
    const fish = !plain && !prompt?.powershell && (await isFish(shell));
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
      let pager;
      const finish = (exitCode, running) => {
        if (done) return;
        done = true;
        listener.dispose();
        end.dispose();
        clearTimeout(quiet);
        clearTimeout(longest);
        if (running) this.#occupied.add(sessionId);
        else this.#occupied.delete(sessionId);
        if (!plain) this.#find(sessionId)?.output?.hideMarkers(false);
        if (capture.leftBehind) type(INTERRUPT);
        resolve({ stdout: capture.output, exitCode, running, ...(pager && { pager }) });
      };
      const giveUp = () => capture.text && finish(WAITS, true);
      const look = async () => {
        const from = Date.now();
        const opened = !pager && (await pagerOn(shell));
        if (done || Date.now() - heardAt < PAGE_MS) return;
        if (opened) {
          pager = opened;
          type("q");
        }
        quiet = setTimeout(giveUp, QUIET_MS - PAGE_MS - (Date.now() - from));
      };
      let heardAt = 0;
      const listenQuietly = () => {
        clearTimeout(quiet);
        heardAt = Date.now();
        quiet = setTimeout(look, PAGE_MS);
      };
      const listener = shell.onData((data) => {
        const exitCode = capture.add(data);
        listenQuietly();
        if (exitCode !== null) finish(exitCode, !!capture.waits);
      });
      // It can take the shell along, and then nothing more comes.
      const end = shell.onExit(({ exitCode }) => finish(exitCode, false));
      const longest = setTimeout(() => finish(WAITS, true), LONGEST_MS);
      if (plain) sendLine(session, lines ? pasted(text) : text);
      else sendLine(session, marked(text, sentinel, prompt, fish));
      listenQuietly();
    });
  }
}

module.exports = { VisibleCommands };
