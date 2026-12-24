const os = require("node:os");
const { version } = require("../package.json");
const { programsOn, runs } = require("./programsOn.cjs");
const { TOKEN, withoutToken } = require("./resumeReports.cjs");

const WINDOWS = process.platform === "win32";
/** Tron uses the console of a current Windows Terminal, which node-pty brings along, unless it is told otherwise. */
const OWN = process.env.TRON_CONSOLE !== "system";

/**
 * node-pty frees the console of Windows once more at a second kill and still uses it at a resize after that, and either
 * ends this whole process with all its shells. It also keeps a thread for every shell that has ended.
 */
function guarded(shell) {
  let open = true;
  for (const name of ["kill", "resize"]) {
    const act = shell[name].bind(shell);
    shell[name] = (...given) => {
      if (!open) return;
      if (name === "kill") open = false;
      act(...given);
    };
  }
  shell.onExit(() => {
    open = false;
    shell._agent?._conoutSocketWorker?.dispose();
  });
  return shell;
}

/** What programs look at to learn which terminal they are in and how many colours it has. */
const TERMINAL = { TERM_PROGRAM: "Tron", TERM_PROGRAM_VERSION: version, COLORTERM: "truecolor" };

/** Other sequences may come first, and in pieces, but no text. */
const QUESTION = /^((?:\x1b\[[\d;?]*[a-zA-Z])*?)\x1b\[c/;
const SEQUENCES = /^(?:\x1b\[[\d;?]*[a-zA-Z])*$/;
/** What xterm.js says of itself when it can show pictures. */
const ANSWER = "\x1b[?62;4;9;22c";
/** For the console the shell starts at the top of an empty screen. What was put back in the terminal moves up. */
const FRESH = "\x1b[2J\x1b[H";

/**
 * A newer console first asks what the terminal can do, and starts the shell when it knows or after three seconds. The
 * page may not be there yet, and the shell would get a second answer as if somebody had typed it.
 */
function introduced(shell) {
  const onData = shell.onData;
  let starting = true;
  let asked = false;
  onData((data) => {
    asked = starting && QUESTION.test(data);
    starting &&= !asked && SEQUENCES.test(data);
    if (asked) shell.write(ANSWER);
  });
  Object.defineProperty(shell, "onData", {
    value: (listener) => onData((data) => listener(asked ? data.replace(QUESTION, `$1${FRESH}`) : data)),
  });
  return shell;
}

/**
 * Starts a shell with node-pty. The console built into Windows keeps pictures and answers for programs to itself, so
 * there it is only used when the newer one does not start. With `token` programs can say how they come back.
 */
function startShell(pty, shell, args, { token, ...options }) {
  const env = { ...withoutToken(options.env), ...TERMINAL, ...(token && { [TOKEN]: token }) };
  const start = (more) => pty.spawn(shell, args, { name: "xterm-256color", ...options, env, ...more });
  if (!WINDOWS) return start();
  const open = (useConptyDll) => introduced(guarded(start({ useConptyDll })));
  if (!OWN) return open(false);
  try {
    return open(true);
  } catch {
    return open(false);
  }
}

/** What a program may take to put its things away, and a shell after it. */
const GOODBYE_MS = 1_200;
const SHELL_MS = 300;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function hangUp(shell) {
  // Windows tells them itself when their console closes.
  const front = WINDOWS ? [] : ((await programsOn(shell)) ?? []).filter(({ pid, isInFront }) => isInFront && pid !== shell.pid);
  for (const { pid } of front) if (runs(pid)) process.kill(pid, "SIGHUP");
  while (front.some(({ pid }) => runs(pid))) await wait(20);
}

/**
 * Ends shells and what runs in them. The programs hear of it first, while they still have a terminal: without one they
 * cannot say their last word, and one that tries can hang there for good.
 */
async function endShells(shells) {
  await Promise.race([Promise.allSettled(shells.map(hangUp)), wait(GOODBYE_MS)]);
  const ended = shells.map((shell) => new Promise((resolve) => shell.onExit(resolve)));
  for (const shell of shells) {
    try {
      shell.kill();
    } catch {
      // It has ended already.
    }
  }
  await Promise.race([Promise.all(ended), wait(SHELL_MS)]);
}

/** The build of Windows whose console wraps lines like the one in use. Since Windows 11 they wrap anew with the width. */
const consoleBuild = WINDOWS ? (OWN ? 26100 : Number(os.release().split(".")[2])) : undefined;

module.exports = { TERMINAL, startShell, endShells, consoleBuild };
