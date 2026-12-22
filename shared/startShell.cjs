const os = require("node:os");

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

const QUESTION = "\x1b[c";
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
  let first = true;
  let asked = false;
  onData((data) => {
    asked = first && data.startsWith(QUESTION);
    first = false;
    if (asked) shell.write(ANSWER);
  });
  Object.defineProperty(shell, "onData", {
    value: (listener) => onData((data) => listener(asked ? FRESH + data.slice(QUESTION.length) : data)),
  });
  return shell;
}

/**
 * Starts a shell with node-pty. The console built into Windows keeps pictures and answers for programs to itself, so
 * there it is only used when the newer one does not start.
 */
function startShell(pty, shell, args, options) {
  const start = (more) => pty.spawn(shell, args, { name: "xterm-256color", ...options, ...more });
  if (!WINDOWS) return start();
  const open = (useConptyDll) => introduced(guarded(start({ useConptyDll })));
  if (!OWN) return open(false);
  try {
    return open(true);
  } catch {
    return open(false);
  }
}

/** The build of Windows whose console wraps lines like the one in use. Since Windows 11 they wrap anew with the width. */
const consoleBuild = WINDOWS ? (OWN ? 26100 : Number(os.release().split(".")[2])) : undefined;

module.exports = { startShell, consoleBuild };
